"""Live Claude sessions of the browser desk (issue #104): a + dialog converses with a headless Claude held by the helper.

One `claude -p` process per dialog, over stream-json both ways: the helper sends the user's messages and answers, reads
Claude's replies, and is the host of its permission prompts (`--permission-prompt-tool stdio`), so AskUserQuestion reaches
the page as a question and any tool other than the reads is denied. Claude never writes: each write it would make is a
fenced ```p2kit-action``` block, which the helper previews with its own rules (the `propose` callback) and the page writes
through the ordinary /action or /timesheet path only on the user's Yes; after a write the open proposals are previewed again
(a proposal event with the same id replaces its card), and the verdicts go back to Claude as one message once none is pending. Standard library only.
"""

import json
import os
import re
import secrets
import signal
import subprocess
import threading
import time
from collections import deque

READ_TOOLS = ('Read', 'Grep', 'Glob')
SESSION_TOOLS = READ_TOOLS + ('AskUserQuestion',)
ACTION_BLOCK = re.compile(r'```p2kit-action[ \t]*\n(.*?)```', re.S)
IDLE_SECONDS = 15 * 60
MAX_SESSIONS = 4
POLL_SECONDS = 25
MAX_TEXT = 4000
# What a headless Claude says when it cannot sign in: the page then asks for the token.
SIGN_IN_FAILED = re.compile(r'authenticat|api key|oauth|/login|logged in|setup-token', re.IGNORECASE)


class SessionError(Exception):
    """A refused session request: the message is shown to the user as it is."""


class ProposalRefused(Exception):
    """A proposal the helper's own rules refuse: the message goes back to Claude, which corrects it."""


def session_command(claude, model, rules):
    """The headless Claude of a desk session: stream-json both ways, the helper answering its permission prompts, the reads
    and AskUserQuestion only, and none of the user's own settings, plugins, hooks or MCP servers."""
    return [claude, '-p', '--model', model, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
            '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio', '--tools', ','.join(SESSION_TOOLS),
            '--setting-sources', 'project,local', '--strict-mcp-config', '--no-session-persistence', '--append-system-prompt', rules]


def session_env(token, environ=None):
    """The environment of a session: the desk's token when set, and no extra plugin folders of the user's sessions."""
    env = dict(os.environ if environ is None else environ)
    env.pop('CLAUDE_CODE_PLUGIN_DIRS', None)
    if token:
        env['CLAUDE_CODE_OAUTH_TOKEN'] = token
    return env


def inside(path, folders):
    """Whether `path` (absolute, or relative to the first folder) lies in one of `folders`."""
    full = os.path.realpath(os.path.join(folders[0], os.path.expanduser(path)))
    return any(full == f or full.startswith(f.rstrip(os.sep) + os.sep) for f in map(os.path.realpath, folders))


def action_blocks(text):
    """The text with its p2kit-action blocks taken out, and the blocks' bodies."""
    blocks = [m.group(1).strip() for m in ACTION_BLOCK.finditer(text)]
    return ACTION_BLOCK.sub('', text).strip(), blocks


class Session:
    """One dialog's Claude: its events for the page, numbered from 0, and what it waits for."""

    def __init__(self, command, cwd, env, prompt, propose, readable, spawn=subprocess.Popen, clock=time.monotonic):
        self.id = secrets.token_urlsafe(12)
        self.propose = propose
        self.readable = readable
        self.clock = clock
        self.touched = clock()
        self.events = []
        self.changed = threading.Condition()
        self.writing = threading.Lock()
        self.questions = {}
        self.pending = {}
        self.verdicts = []
        self.refusals = []
        self.busy = False
        self.closed = False
        self.errors = deque(maxlen=20)
        self.process = spawn(command, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             text=True, bufsize=1, start_new_session=True)
        threading.Thread(target=self.read_errors, daemon=True).start()
        self.send({'type': 'control_request', 'request_id': 'init', 'request': {'subtype': 'initialize', 'hooks': None}})
        self.say(prompt, shown=False)
        threading.Thread(target=self.read, daemon=True).start()

    # ---- to the page

    def emit(self, event):
        with self.changed:
            self.events.append(dict(event, n=len(self.events)))
            self.changed.notify_all()

    def poll(self, after, timeout=POLL_SECONDS):
        """The events after the `after`-th, waiting up to `timeout` s for one; and whether the session is over."""
        self.touched = self.clock()
        with self.changed:
            self.changed.wait_for(lambda: len(self.events) > after or self.closed, timeout)
            return self.events[after:], self.closed

    # ---- to Claude

    def send(self, message):
        with self.writing:
            if self.closed or self.process.stdin is None:
                return
            try:
                self.process.stdin.write(json.dumps(message) + '\n')
                self.process.stdin.flush()
            except (BrokenPipeError, OSError, ValueError):
                pass

    def say(self, text, shown=True):
        """A user turn: the user's own words, or the desk's message on their verdicts."""
        if not isinstance(text, str) or not text.strip():
            raise SessionError('say something')
        self.touched = self.clock()
        self.busy = True
        if shown:
            self.emit({'type': 'you', 'text': text.strip()[:MAX_TEXT]})
        self.emit({'type': 'busy'})
        self.send({'type': 'user', 'message': {'role': 'user', 'content': text}, 'parent_tool_use_id': None, 'session_id': ''})

    def answer(self, question, answers):
        """The user's choice on a question Claude asked with AskUserQuestion: {question text: chosen label or free text}."""
        found = self.questions.pop(question, None)
        if found is None:
            raise SessionError('that question is no longer open')
        if not isinstance(answers, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in answers.items()):
            raise SessionError('an answer is a text per question')
        self.touched = self.clock()
        self.emit({'type': 'answered', 'question': question, 'answers': answers})
        self.allow(question, dict(found, answers=answers))

    def verdict(self, proposal, ok, note=''):
        """The user's Yes (written by the desk) or No on a proposal; the verdicts reach Claude once none is pending. After
        either the proposals still open are previewed again: entries of one register are numbered after the open ones before
        them, so a write or a refusal moves their ids."""
        found = self.pending.pop(proposal, None)
        if found is None:
            raise SessionError('that proposal is no longer open')
        self.touched = self.clock()
        line = f'- {found[0]}: ' + ('confirmed, and written by the desk.' if ok else 'rejected by the user' + (f': {note.strip()}' if isinstance(note, str) and note.strip() else '.'))
        self.verdicts.append(line)
        self.emit({'type': 'verdict', 'proposal': proposal, 'ok': bool(ok)})
        self.repreview()
        self.flush()

    def repreview(self):
        """Each open proposal previewed again on the files as they are now; one the rules now refuse is dropped and told to Claude."""
        earlier = []
        for key, (summary, action) in list(self.pending.items()):
            try:
                proposal = self.propose(action, list(earlier))
            except ProposalRefused as error:
                del self.pending[key]
                self.verdicts.append(f'- {summary}: dropped, the desk now refuses it: {error}')
                self.emit({'type': 'verdict', 'proposal': key, 'ok': False})
                continue
            self.pending[key] = (proposal.get('summary') or action.get('kind'), action)
            earlier.append(action)
            self.emit(dict({'type': 'proposal', 'id': key, 'action': action}, **proposal))

    def flush(self):
        """Tells Claude the verdicts once none is pending and its turn is over."""
        if self.pending or self.busy or not self.verdicts:
            return
        lines, self.verdicts = self.verdicts, []
        self.say('The desk, on your proposals:\n' + '\n'.join(lines), shown=False)

    def allow(self, request_id, tool_input):
        self.send({'type': 'control_response', 'response': {'subtype': 'success', 'request_id': request_id,
                                                            'response': {'behavior': 'allow', 'updatedInput': tool_input}}})

    def deny(self, request_id, message):
        self.send({'type': 'control_response', 'response': {'subtype': 'success', 'request_id': request_id,
                                                            'response': {'behavior': 'deny', 'message': message}}})

    def close(self):
        if self.closed:
            return
        with self.writing:
            self.closed = True
        try:
            os.killpg(self.process.pid, signal.SIGTERM)
        except (ProcessLookupError, PermissionError):
            pass
        with self.changed:
            self.changed.notify_all()

    # ---- from Claude

    def read_errors(self):
        for line in self.process.stderr:
            self.errors.append(line.rstrip())
        self.process.stderr.close()

    def read(self):
        for line in self.process.stdout:
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if isinstance(message, dict):
                self.handle(message)
        self.process.wait()
        if not self.closed:
            tail = ' '.join(self.errors)[-300:]
            self.emit({'type': 'error', 'text': 'Claude stopped' + (f': {tail}' if tail else f' (exit {self.process.returncode})'),
                       'signIn': bool(SIGN_IN_FAILED.search(tail))})
        with self.writing:
            self.closed = True
            for pipe in (self.process.stdin, self.process.stdout):
                try:
                    pipe.close()
                except (OSError, ValueError):
                    pass
        with self.changed:
            self.changed.notify_all()

    def handle(self, message):
        kind = message.get('type')
        if kind == 'assistant':
            for block in (message.get('message') or {}).get('content') or []:
                if isinstance(block, dict) and block.get('type') == 'text':
                    self.reply(block.get('text') or '')
        elif kind == 'control_request':
            self.control(message.get('request_id'), message.get('request') or {})
        elif kind == 'result':
            self.busy = False
            text = str(message.get('result') or '')
            if message.get('is_error') or (not message.get('total_cost_usd') and SIGN_IN_FAILED.search(text)):
                self.emit({'type': 'error', 'text': text[:300] or 'Claude answered with an error', 'signIn': bool(SIGN_IN_FAILED.search(text))})
            if self.refusals:
                lines, self.refusals = self.refusals, []
                return self.say('The desk refused these proposals; correct them:\n' + '\n'.join(lines), shown=False)
            self.emit({'type': 'idle'})
            self.flush()

    def reply(self, text):
        shown, blocks = action_blocks(text)
        if shown:
            self.emit({'type': 'text', 'text': shown[:MAX_TEXT]})
        for body in blocks:
            try:
                action = json.loads(body)
                if not isinstance(action, dict):
                    raise ProposalRefused('a proposal is one JSON object')
                proposal = self.propose(action, [a for _, a in self.pending.values()])
            except ValueError:
                self.refusals.append('- a p2kit-action block that is not JSON: ' + body[:200])
                continue
            except ProposalRefused as error:
                self.refusals.append(f'- {json.dumps(action)[:300]}: {error}')
                continue
            key = secrets.token_urlsafe(8)
            self.pending[key] = (proposal.get('summary') or action.get('kind'), action)
            self.emit(dict({'type': 'proposal', 'id': key, 'action': action}, **proposal))

    def control(self, request_id, request):
        if request.get('subtype') != 'can_use_tool':
            return
        tool, tool_input = request.get('tool_name'), request.get('input') or {}
        if tool == 'AskUserQuestion' and isinstance(tool_input.get('questions'), list):
            self.questions[request_id] = tool_input
            return self.emit({'type': 'question', 'id': request_id, 'questions': tool_input['questions']})
        if tool in READ_TOOLS:
            path = tool_input.get('file_path') or tool_input.get('path')
            if not path or self.readable(path):
                return self.allow(request_id, tool_input)
            return self.deny(request_id, 'outside the folders the desk lets you read')
        self.deny(request_id, 'not available on the desk: propose the write as a p2kit-action block')


class Sessions:
    """The live sessions of the helper, by id; idle ones end after IDLE_SECONDS, and at most MAX_SESSIONS run."""

    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.lock = threading.Lock()
        self.by_id = {}

    def add(self, make):
        with self.lock:
            self.reap()
            if len(self.by_id) >= MAX_SESSIONS:
                oldest = min(self.by_id.values(), key=lambda s: s.touched)
                oldest.close()
                del self.by_id[oldest.id]
            session = make()
            self.by_id[session.id] = session
            return session

    def get(self, session_id):
        with self.lock:
            self.reap()
            found = self.by_id.get(session_id) if isinstance(session_id, str) else None
        if found is None:
            raise SessionError('this conversation has ended: open the dialog again')
        return found

    def end(self, session_id):
        with self.lock:
            found = self.by_id.pop(session_id, None) if isinstance(session_id, str) else None
        if found:
            found.close()

    def reap(self):
        now = self.clock()
        for key, session in list(self.by_id.items()):
            # An ended session stays a minute, so the page still reads why it ended.
            if (session.closed and now - session.touched > 60) or now - session.touched > IDLE_SECONDS:
                session.close()
                del self.by_id[key]

    def close_all(self):
        with self.lock:
            for session in self.by_id.values():
                session.close()
            self.by_id.clear()
