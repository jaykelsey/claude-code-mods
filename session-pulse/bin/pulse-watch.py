#!/usr/bin/env python3
"""pulse-watch: the session-pulse board in a terminal window of its own.

It needs no Claude Code session: it reads the status files the sessions write
(~/.claude/session-pulse/live), draws them every two seconds, and writes nothing:
no file, no model call, nothing sent out. Python 3.8 or later, standard library only.

With --web the same board is a page of tiles in a browser window: the program serves it on
127.0.0.1 only, to this computer alone, and the page asks it for the board every two seconds.
In that mode alone it also reads the end of each session's transcript (~/.claude/projects), to
show the last thing Claude wrote there, and writes one file of its own: what the person edits
on the tiles (a name, a goal, a note, pins, hidden tiles, the order), in
~/.claude/session-pulse/board-edits.json. The sessions never read that file.

The rows, their order, their words and the avatars follow the mod's own code
(hooks/model.ts, hooks/story.ts, hooks/avatar.ts, hooks/look.ts). A change to
what the board shows there belongs here too; bin/test_pulse_watch.py pins both.
"""

import json
import os
import re
import signal
import sys
import time

HELP = """pulse-watch: the session-pulse board in its own terminal window.

  python3 pulse-watch.py [--once] [--bell] [--no-color] [--dir <folder>]
  python3 pulse-watch.py --web [--port <number>] [--no-open] [--dir <folder>]

  --web        show the board in a browser window instead: a page served to this computer only
               (127.0.0.1), opened in your browser. Ctrl+C here stops it.
  --port       the port for --web (default 8765; the next free one if it is taken)
  --no-open    with --web: print the address and do not open the browser
  --no-transcripts  with --web: do not read the sessions' transcripts, so a tile has no
               "Claude, most recently" text
  --once       print the board once and exit
  --bell       ring the terminal bell when another session starts to wait on you
  --no-color   plain text, no avatars (also when NO_COLOR is set or the output is not a terminal)
  --dir        the folder of status files (default: ~/.claude/session-pulse/live)

Keys: q or Ctrl+C quits. In the terminal it only reads the status files; it writes and sends nothing.
With --web it answers requests from this computer alone and sends nothing out. It also reads the end
of each session's transcript, for Claude's latest words, and keeps what you edit on the tiles in one
file, ~/.claude/session-pulse/board-edits.json."""

REFRESH_S = 2.0
# A status file is a few hundred bytes: anything much larger is not one.
MAX_BYTES = 65536

# ---------------------------------------------------------------------------
# The status file (hooks/model.ts)
# ---------------------------------------------------------------------------

READY_MS = 30 * 60000
OFFLINE_MIN_MS = 20000
STALE_MS = 24 * 3600000
SKEW_MS = 5000
TITLE_CHARS = 60
WORDS_CHARS = 40
LINE_CHARS = 160
STEP_CHARS = 100

STATES = ("needs", "working", "failed", "ready", "idle")
ORDER = ("needs", "working", "failed", "ready", "idle", "offline")
GLYPH = {"needs": "▲", "working": "◐", "ready": "✓", "failed": "✕", "idle": "○", "offline": "◌"}

LIVE_NAME = re.compile(r"^[A-Za-z0-9_-]{1,80}\.json$")
# Control and direction characters: never drawn.
UNSAFE = re.compile("[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]+")
SPACES = re.compile(r"\s+")


def units(text):
    """The length of a text as the mod counts it: UTF-16 units."""
    return len(text.encode("utf-16-le")) // 2


def clean(text, most):
    """Text from a file, made safe to draw: one line, no control characters, cut to `most`."""
    if not isinstance(text, str):
        return ""
    flat = SPACES.sub(" ", UNSAFE.sub(" ", text)).strip()
    if units(flat) <= most:
        return flat
    cut = flat.encode("utf-16-le")[: (most - 1) * 2].decode("utf-16-le", "ignore")
    return cut.rstrip() + "…"


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value and abs(value) != float("inf")


def parse_file(text, now):
    """One session's status file, or None for anything that is not one (a half write, junk)."""
    try:
        one = json.loads(text)
    except ValueError:
        return None
    if not isinstance(one, dict):
        return None
    ident = one.get("id")
    if one.get("v") != 1 or isinstance(one.get("v"), bool) or not isinstance(ident, str) or not LIVE_NAME.match(ident + ".json"):
        return None
    state = one.get("state")
    if state not in STATES:
        return None
    if not (is_number(one.get("beat")) and is_number(one.get("since")) and is_number(one.get("every")) and one["every"] > 0):
        return None
    # A beat ahead of this clock is cut back to it: no file stays alive on a time that has not come.
    beat = min(one["beat"], now + SKEW_MS)
    file = {
        "id": ident,
        "beat": beat,
        "every": min(one["every"], 60000),
        "project": clean(one.get("project"), 40) or "session",
        "title": clean(one.get("title"), TITLE_CHARS),
        "state": state,
        "since": min(one["since"], beat),
        "words": clean(one.get("words"), WORDS_CHARS),
        "closed": one.get("closed") is True,
    }
    for key, most in (("goal", LINE_CHARS), ("now", STEP_CHARS), ("last", LINE_CHARS), ("ask", LINE_CHARS)):
        file[key] = clean(one.get(key), most)
    return file


def span(ms):
    minutes = int(max(0, ms) // 60000)
    if minutes < 1:
        return "<1m"
    if minutes < 60:
        return "%dm" % minutes
    hours = minutes // 60
    if hours < 24:
        return "%dh" % hours if minutes % 60 == 0 else "%dh %dm" % (hours, minutes % 60)
    return "%dd" % (hours // 24)


def time_words(state, since, now):
    gone = span(now - since)
    if state == "needs":
        return "waited " + gone
    if state == "working":
        return gone
    if state in ("idle", "offline"):
        return "now" if gone == "<1m" else gone
    return "just now" if gone == "<1m" else gone + " ago"


def row_of(file, now):
    """A session's row at `now`. A `ready` past READY_MS reads idle; a file that stopped beating is offline."""
    row = {"id": file["id"], "title": file["title"] or file["project"], "goal": file["goal"], "now": file["now"], "last": file["last"], "ask": ""}
    if now - file["beat"] > max(OFFLINE_MIN_MS, 3 * file["every"]):
        row.update(state="offline", words="Offline", time=time_words("offline", file["beat"], now), since=file["beat"])
        return row
    is_stale = file["state"] == "ready" and now - file["since"] >= READY_MS
    state = "idle" if is_stale else file["state"]
    row.update(state=state, words="Idle" if is_stale else file["words"], time=time_words(state, file["since"], now), since=file["since"])
    # A question belongs to the wait it was asked in.
    if state == "needs":
        row["ask"] = file["ask"]
    return row


def sort_rows(rows):
    """By state, then needs and working longest first, the rest newest first. Stable, as the board's sort is."""
    def key(row):
        oldest_first = row["state"] in ("needs", "working")
        return (ORDER.index(row["state"]), row["since"] if oldest_first else -row["since"])
    return sorted(rows, key=key)


def state_word(state, count):
    if state == "needs":
        return "needs you" if count == 1 else "need you"
    return state


def details_of(row):
    """Under a row: what the session is for, then its question, current step or last result (hooks/story.ts)."""
    if row["state"] in ("idle", "offline"):
        return []
    details = []
    if row["goal"]:
        details.append(("Goal", row["goal"]))
    if row["state"] == "needs" and row["ask"]:
        details.append(("Asks", row["ask"]))
    elif row["state"] == "ready" and row["last"]:
        details.append(("Last", row["last"]))
    elif row["now"]:
        details.append(("Now", row["now"]))
    elif row["last"]:
        details.append(("Last", row["last"]))
    return details


# ---------------------------------------------------------------------------
# The avatar (hooks/look.ts, hooks/avatar.ts)
# ---------------------------------------------------------------------------

HAIR = (("#2f2a4f", "#4d4780"), ("#3b2416", "#6b4226"), ("#111318", "#2c313c"), ("#7a3b1d", "#b5622f"),
        ("#c9a13b", "#ecd078"), ("#5a5f6e", "#9aa1b3"), ("#7a2f4f", "#b8507c"), ("#1f4d4a", "#34807a"))
HOODIE = (("#d97757", "#b25a3f"), ("#4f8fd9", "#356bab"), ("#5fae6b", "#3f8249"), ("#9a6fd9", "#7450ab"),
          ("#d9b84f", "#a88a2f"), ("#d95f8a", "#ab4067"), ("#4fb8b8", "#338a8a"), ("#8a93a8", "#646c80"))
CUPS = ("#49c5b6", "#ffd866", "#ff7b86", "#82c4ff", "#c4b5fd", "#f4f4f5")
SKIN = (("#eab890", "#c98e69", "#e79a8a"), ("#f6d3b8", "#dba988", "#f0a898"),
        ("#c68e63", "#a06c45", "#c47a66"), ("#8d5a3b", "#6b4028", "#a0604e"))
FIXED = {"e": "#1f1b33", "w": "#ffffff", "P": "#3a3f55"}
GREY = "#4a4d57"

MINI_WIDTH = 8
MINI_ROWS = (".PhhhhP.", "PhHhhhhP", "phsssshp", "psessesp", ".ssssss.", ".ccCCcc.")
MINI_ASLEEP = "psSssSsp"
# Which rows a shorter avatar keeps: one text line is the hair over the eyes, two are the head without the hoodie.
MINI_KEPT = {1: (1, 3), 2: (1, 2, 3, 4), 3: (0, 1, 2, 3, 4, 5)}
AVATAR_MIN_COLUMNS = 48


def hash_of(text):
    """FNV-1a over the id's UTF-16 units, folded, as an unsigned 32-bit number."""
    value = 0x811C9DC5
    data = text.encode("utf-16-le")
    for at in range(0, len(data), 2):
        value ^= data[at] | (data[at + 1] << 8)
        value = (value * 0x01000193) & 0xFFFFFFFF
    return (value ^ (value >> 15)) & 0xFFFFFFFF


def look_of(session_id):
    """The colours a session's companion wears, by the letters the sprite uses, and the look's key."""
    if not session_id:
        hair = hoodie = cups = skin = 0
    else:
        value = hash_of(session_id)
        hair, hoodie, cups, skin = (value >> 8) % len(HAIR), value % len(HOODIE), (value >> 16) % len(CUPS), (value >> 24) % len(SKIN)
    colors = {"h": HAIR[hair][0], "H": HAIR[hair][1], "c": HOODIE[hoodie][0], "C": HOODIE[hoodie][1], "p": CUPS[cups],
              "s": SKIN[skin][0], "S": SKIN[skin][1], "b": SKIN[skin][2]}
    return "%d.%d.%d.%d" % (hair, hoodie, cups, skin), colors


# A nickname for each session, for the browser's tiles: two short words picked from the session id,
# so a session keeps its name. The first word goes with the hoodie its avatar wears, in HOODIE's order.
NICK_FIRST = ("Ember", "Azure", "Mossy", "Plum", "Honey", "Rosy", "Minty", "Misty")
NICK_SECOND = ("Otter", "Fox", "Wren", "Panda", "Koala", "Lynx", "Finch", "Badger", "Moth", "Newt", "Heron", "Gecko", "Bison", "Robin", "Yak", "Puffin",
               "Lemur", "Crab", "Owl", "Hare", "Seal", "Stoat", "Pika", "Ibis", "Mole", "Shrew", "Tapir", "Quail", "Dingo", "Bee", "Kiwi", "Squid")


def nick_of(session_id, step=0):
    """The session's nickname: its hoodie's word, then an animal picked by other bits of the id's hash (step moves on to the next animal)."""
    value = hash_of(session_id) if session_id else 0
    return "%s %s" % (NICK_FIRST[value % len(NICK_FIRST)], NICK_SECOND[((value >> 3) + step) % len(NICK_SECOND)])


def nicks_of(session_ids):
    """A nickname for each session on the board, no two alike: where two would share one, the later id takes the next free animal."""
    nicks, taken = {}, set()
    for session_id in sorted(set(session_ids)):
        for step in range(len(NICK_SECOND)):
            nick = nick_of(session_id, step)
            if nick not in taken:
                break
        taken.add(nick)
        nicks[session_id] = nick
    return nicks


def rgb_of(color):
    return int(color[1:3], 16), int(color[3:5], 16), int(color[5:7], 16)


def blend(color, toward, amount):
    """Mixes `color` toward `toward`, rounding halves up as the mod's Math.round does."""
    return "#" + "".join("%02x" % int(a + (b - a) * amount + 0.5) for a, b in zip(rgb_of(color), rgb_of(toward)))


def avatar_colors(session_id, state):
    colors = dict(FIXED)
    colors.update(look_of(session_id)[1])
    if state == "offline":
        colors = {letter: blend(color, GREY, 0.6) for letter, color in colors.items()}
    return colors


def avatar_text(session_id, state, lines):
    """A session's avatar as `lines` strings of eight cells: half blocks in true colour, on the terminal's own background."""
    tall = 3 if lines >= 3 else 2 if lines == 2 else 1
    colors = avatar_colors(session_id, state)
    rows = [MINI_ASLEEP if at == 3 and state == "offline" else MINI_ROWS[at] for at in MINI_KEPT[tall]]
    out = []
    for at in range(0, len(rows), 2):
        text = ""
        for col in range(MINI_WIDTH):
            top = colors.get(rows[at][col])
            bottom = colors.get(rows[at + 1][col])
            if top is None and bottom is None:
                text += " "
            elif top is None:
                text += "\x1b[38;2;%d;%d;%dm▄\x1b[0m" % rgb_of(bottom)
            elif bottom is None:
                text += "\x1b[38;2;%d;%d;%dm▀\x1b[0m" % rgb_of(top)
            else:
                text += "\x1b[38;2;%d;%d;%d;48;2;%d;%d;%dm▀\x1b[0m" % (rgb_of(top) + rgb_of(bottom))
        out.append(text)
    return out


# ---------------------------------------------------------------------------
# The board as text
# ---------------------------------------------------------------------------

STATE_SGR = {"needs": "33", "working": "34", "ready": "32", "failed": "31", "idle": "2", "offline": "2"}


def fit(text, width):
    """`text` in at most `width` cells, cut with an ellipsis."""
    if width <= 0:
        return ""
    return text if len(text) <= width else text[: max(0, width - 1)] + "…"


def paint(text, sgr, has_color):
    return "\x1b[%sm%s\x1b[0m" % (sgr, text) if has_color and sgr and text else text


def counts_words(counts):
    parts = ["%s %d %s" % (GLYPH[state], counts[state], state_word(state, counts[state])) for state in ("needs", "working", "ready", "failed") if counts[state] > 0]
    return " · ".join(parts) if parts else "nothing running"


def folded_words(rows):
    counts = {state: 0 for state in ORDER}
    for row in rows:
        counts[row["state"]] += 1
    return "+" + ", ".join("%d %s" % (counts[state], state_word(state, counts[state])) for state in ORDER if counts[state] > 0)


def entry_lines(row, width, has_color):
    """One session: its row, then the lines under it, each `width` cells at most."""
    sgr = STATE_SGR[row["state"]]
    tail = "%s %s" % (row["words"], row["time"])
    room = max(4, width - 2 - len(fit(tail, max(0, width - 8))) - 2)
    name = fit(row["title"], room)
    status = fit(tail, max(0, width - 2 - len(name) - 2))
    gap = " " * max(2, width - 2 - len(name) - len(status))
    is_loud = row["state"] in ("needs", "failed")
    name_sgr = "1" if row["state"] == "needs" else "2" if row["state"] == "offline" else ""
    lines = [paint(GLYPH[row["state"]], sgr, has_color) + " " + paint(name, name_sgr, has_color) + gap + paint(status, sgr if is_loud else "2", has_color)]
    for label, text in details_of(row):
        lead = "  %s " % label
        lines.append(paint(lead, "2", has_color) + paint(fit(text, max(0, width - len(lead))), "33" if label == "Asks" else "" if label == "Goal" else "2", has_color))
    return lines


def board_text(files, now, columns, rows, has_color, foot=None):
    """The whole board for a terminal of `columns` by `rows`: (lines, title, how many sessions wait).

    Every session with a file is here, in the board's order; closed files and files not written
    for a day are left out. What does not fit the height is counted on one line.
    """
    columns = max(20, int(columns))
    seen = set()
    listed = []
    for file in files:
        if file["closed"] or file["id"] in seen or now - file["beat"] >= STALE_MS:
            continue
        seen.add(file["id"])
        listed.append(row_of(file, now))
    ordered = sort_rows(listed)
    counts = {state: 0 for state in ORDER}
    for row in ordered:
        counts[row["state"]] += 1

    words = counts_words(counts)
    lines = [paint("Sessions", "1", has_color) + "  " + paint(fit(words, columns - 10), "2", has_color), ""]
    if not ordered:
        lines.append(paint(fit("No session on this machine right now.", columns), "2", has_color))

    # Avatars need true colour and the room; without either the rows stand alone.
    has_faces = has_color and columns >= AVATAR_MIN_COLUMNS
    width = columns - MINI_WIDTH - 1 if has_faces else columns
    # Kept free under an entry: its blank line, a line for what did not fit, and the foot under a blank.
    floor = (0 if foot is None else 2) + 2
    left = []
    for row in ordered:
        entry = entry_lines(row, width, has_color)
        if left or len(lines) + len(entry) + floor > max(8, int(rows)):
            left.append(row)
            continue
        if has_faces:
            faces = avatar_text(row["id"], row["state"], len(entry))
            entry = [(faces[at] if at < len(faces) else " " * MINI_WIDTH) + " " + text for at, text in enumerate(entry)]
        lines.extend(entry)
        lines.append("")
    if left:
        lines.append(paint(fit(folded_words(left), columns), "2", has_color))
    if foot is not None:
        if lines[-1] != "":
            lines.append("")
        lines.append(paint(fit(foot, columns), "2", has_color))

    if counts["needs"] > 0:
        title = "▲ %d %s · Sessions" % (counts["needs"], state_word("needs", counts["needs"]))
    else:
        title = "Sessions · " + re.sub("[▲◐✓✕] ", "", words)
    return lines, title, counts["needs"]


def title_safe(text):
    """Text safe for a terminal title: no control characters, so nothing in it ends the title early."""
    return re.sub("[\u0000-\u001f\u007f-\u009f]", " ", text)[:80]


# ---------------------------------------------------------------------------
# The board in a browser window (--web)
# ---------------------------------------------------------------------------

HEAD_WIDTH = 16
# The companion's head (hooks/avatar.ts): 16 across, 12 down.
HEAD_ROWS = (".....PPPPPP.....", "...PhhhhhhhhP...", "..PhhHHhhhhhhP..", ".PhhHhhhhhhhhhP.", ".PhhhhsssshhhhP.", ".PhhsssssssshhP.",
             "pphsssssssssshpp", "pphsssssssssshpp", "ppsbssssssssbspp", "...ssssssssss...", "....ssssssss....", "......SSSS......")
SMILE = ((6, 9, 1, 1), (7, 10, 2, 1), (9, 9, 1, 1))
# The face of each state, as (x, y, width, height) in the eye colour.
FACE = {
    "needs": ((5, 6, 1, 2), (10, 6, 1, 2)) + SMILE,
    "working": ((6, 6, 1, 2), (11, 6, 1, 2)) + SMILE,
    "ready": ((4, 7, 1, 1), (5, 6, 1, 1), (6, 7, 1, 1), (9, 7, 1, 1), (10, 6, 1, 1), (11, 7, 1, 1)) + SMILE,
    "failed": ((4, 5, 1, 1), (5, 6, 1, 1), (4, 7, 1, 1), (11, 5, 1, 1), (10, 6, 1, 1), (11, 7, 1, 1), (7, 9, 2, 1), (6, 10, 1, 1), (9, 10, 1, 1)),
    "idle": ((5, 6, 1, 2), (10, 6, 1, 2)) + SMILE,
    "offline": ((4, 7, 2, 1), (10, 7, 2, 1), (7, 10, 2, 1)),
}


def head_svg(session_id, state):
    """A session's avatar as an SVG image: the companion's head with the face of the state. Only sprite pixels and colours go in."""
    colors = avatar_colors(session_id, state)
    grid = [[colors.get(letter) for letter in row] for row in HEAD_ROWS]
    for x, y, width, height in FACE[state]:
        for row in range(y, y + height):
            for col in range(x, x + width):
                grid[row][col] = colors["e"]
    rects = []
    for y, row in enumerate(grid):
        x = 0
        while x < HEAD_WIDTH:
            color = row[x]
            end = x + 1
            while end < HEAD_WIDTH and row[end] == color:
                end += 1
            if color is not None:
                rects.append('<rect x="%d" y="%d" width="%d" height="1" fill="%s"/>' % (x, y, end - x, color))
            x = end
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 12" shape-rendering="crispEdges">%s</svg>' % "".join(rects)


# What the page shows of Claude's latest words, at most.
RECENT_CHARS = 700
RECENT_LINES = 12
# How much of a transcript's end is read to find them.
TAIL_BYTES = 262144
# What a person may write on a tile.
NOTE_CHARS = 500
EDIT_BYTES = 16384
MAX_TILES = 500
# An edit for a session whose file has been gone this long is dropped at the next save.
EDIT_KEEP_MS = 30 * 24 * 3600000


def tidy_text(text, most=RECENT_CHARS, lines=RECENT_LINES):
    """Claude's words for a tile: no control characters, no runs of blank lines, the start of them when they are long."""
    kept = []
    for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = UNSAFE.sub(" ", line).rstrip()
        if line == "" and (not kept or kept[-1] == ""):
            continue
        kept.append(line)
    while kept and kept[-1] == "":
        kept.pop()
    is_cut = len(kept) > lines
    out = "\n".join(kept[:lines])
    if len(out) > most:
        out = out[: most - 1].rstrip()
        is_cut = True
    return out + "…" if is_cut and out else out


def last_words(path):
    """The text of the last message Claude wrote in the main thread of a transcript, read from the file's end; '' when there is none."""
    with open(path, "rb") as handle:
        handle.seek(0, os.SEEK_END)
        size = handle.tell()
        start = max(0, size - TAIL_BYTES)
        handle.seek(start)
        data = handle.read()
    lines = data.split(b"\n")
    if start > 0:
        # The first line began before the part read.
        lines = lines[1:]
    for raw in reversed(lines):
        if b'"assistant"' not in raw:
            continue
        try:
            one = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeError):
            continue
        if not isinstance(one, dict) or one.get("type") != "assistant" or one.get("isSidechain") is True:
            continue
        message = one.get("message")
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, list):
            continue
        text = "\n".join(block["text"] for block in content if isinstance(block, dict) and block.get("type") == "text" and isinstance(block.get("text"), str))
        if text.strip():
            return tidy_text(text)
    return ""


class Recent:
    """Each session's latest words from Claude, from its transcript beside the status files. A transcript is read again only when it changed."""

    def __init__(self, projects):
        self.projects = projects
        self.paths = {}
        self.texts = {}
        self.looked = {}

    def path_of(self, session_id, now):
        known = self.paths.get(session_id)
        if known is not None and os.path.isfile(known):
            return known
        # A session with no transcript yet is looked for again every ten seconds, not at every draw.
        if now - self.looked.get(session_id, 0) < 10000:
            return None
        self.looked[session_id] = now
        try:
            folders = sorted(os.listdir(self.projects))
        except OSError:
            return None
        for name in folders:
            path = os.path.join(self.projects, name, session_id + ".jsonl")
            if os.path.isfile(path) and not os.path.islink(path):
                self.paths[session_id] = path
                return path
        return None

    def text(self, session_id, now):
        if not LIVE_NAME.match(session_id + ".json"):
            return ""
        path = self.path_of(session_id, now)
        if path is None:
            return ""
        try:
            stat = os.stat(path)
            stamp = (stat.st_mtime_ns, stat.st_size)
            known = self.texts.get(session_id)
            if known is None or known[0] != stamp:
                known = (stamp, last_words(path))
                self.texts[session_id] = known
            return known[1]
        except OSError:
            return ""


def clean_note(text):
    """A person's note: a few lines of plain text."""
    if not isinstance(text, str):
        return ""
    lines = [SPACES.sub(" ", UNSAFE.sub(" ", line)).strip() for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    return "\n".join(lines).strip()[:NOTE_CHARS]


class Edits:
    """What a person changed on the board's tiles: a name, a goal, a note, a pin, hiding, and the order.

    Kept in one file beside the status files' folder. The sessions never read it: these are the
    board's own labels, and a session's name and goal stay as the session has them.
    """

    def __init__(self, path):
        import threading
        self.path = path
        self.lock = threading.Lock()
        self.tiles = {}
        self.order = []
        self.load()

    def load(self):
        try:
            with open(self.path, "r", encoding="utf-8") as handle:
                data = json.load(handle)
        except (OSError, ValueError, UnicodeError):
            return
        if not isinstance(data, dict):
            return
        tiles = data.get("tiles")
        if isinstance(tiles, dict):
            for ident, tile in list(tiles.items())[:MAX_TILES]:
                if isinstance(ident, str) and LIVE_NAME.match(ident + ".json") and isinstance(tile, dict):
                    kept = self.tile_of(tile)
                    if kept:
                        kept["at"] = tile.get("at") if is_number(tile.get("at")) else 0
                        self.tiles[ident] = kept
        self.order = self.order_of(data.get("order"))

    @staticmethod
    def tile_of(tile):
        """A tile's edits, cleaned; only what is set."""
        kept = {}
        name, goal, note = clean(tile.get("name"), TITLE_CHARS), clean(tile.get("goal"), LINE_CHARS), clean_note(tile.get("note"))
        if name:
            kept["name"] = name
        if goal:
            kept["goal"] = goal
        if note:
            kept["note"] = note
        for key in ("pinned", "hidden"):
            if tile.get(key) is True:
                kept[key] = True
        return kept

    @staticmethod
    def order_of(order):
        if not isinstance(order, list):
            return []
        seen = []
        for ident in order[:MAX_TILES]:
            if isinstance(ident, str) and LIVE_NAME.match(ident + ".json") and ident not in seen:
                seen.append(ident)
        return seen

    def apply(self, change, now, live_ids=()):
        """One change from the page. True when it was one this board takes, and it is saved."""
        if not isinstance(change, dict):
            return False
        with self.lock:
            if "order" in change:
                if change["order"] is not None and not isinstance(change["order"], list):
                    return False
                self.order = self.order_of(change["order"])
            else:
                ident = change.get("id")
                if not isinstance(ident, str) or not LIVE_NAME.match(ident + ".json"):
                    return False
                if change.get("reset") is True:
                    self.tiles.pop(ident, None)
                else:
                    patch = change.get("set")
                    if not isinstance(patch, dict) or not set(patch) <= {"name", "goal", "note", "pinned", "hidden"}:
                        return False
                    if ident not in self.tiles and len(self.tiles) >= MAX_TILES:
                        return False
                    merged = dict(self.tiles.get(ident, {}))
                    merged.update(patch)
                    kept = self.tile_of(merged)
                    if kept:
                        kept["at"] = now
                        self.tiles[ident] = kept
                    else:
                        self.tiles.pop(ident, None)
            # Edits of sessions long gone go, so the file does not grow for ever.
            live = set(live_ids)
            for ident in [one for one, tile in self.tiles.items() if one not in live and now - tile.get("at", 0) > EDIT_KEEP_MS]:
                del self.tiles[ident]
            self.order = [ident for ident in self.order if ident in live or ident in self.tiles]
            self.save()
        return True

    def save(self):
        """Writes the file whole, beside itself first, so a reader never sees half of it. Only this user may read it."""
        text = json.dumps({"v": 1, "tiles": self.tiles, "order": self.order}, ensure_ascii=False, indent=1)
        temp = self.path + ".tmp"
        handle = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            out.write(text)
        os.replace(temp, self.path)

    def snapshot(self):
        with self.lock:
            return {ident: dict(tile) for ident, tile in self.tiles.items()}, list(self.order)


def board_data(files, now, clock="", edits=None, recent=None):
    """The board for the page: a tile for every session, with its words, its lines, its avatar,
    Claude's latest words, and what the person changed on it. Hidden tiles are only named."""
    seen = set()
    listed = []
    for file in files:
        if file["closed"] or file["id"] in seen or now - file["beat"] >= STALE_MS:
            continue
        seen.add(file["id"])
        listed.append(row_of(file, now))
    ordered = sort_rows(listed)
    tiles, order = edits.snapshot() if edits is not None else ({}, [])

    # Pinned tiles first, then the person's own order, then the board's: what needs you first.
    place = {ident: at for at, ident in enumerate(order)}
    board_place = {row["id"]: at for at, row in enumerate(ordered)}
    def key(row):
        mine = tiles.get(row["id"], {})
        return (0 if mine.get("pinned") else 1, place.get(row["id"], len(place)), board_place[row["id"]])
    ordered = sorted(ordered, key=key)

    rows = []
    hidden = []
    nicks = nicks_of(row["id"] for row in ordered)
    counts = {state: 0 for state in ORDER}
    for row in ordered:
        mine = tiles.get(row["id"], {})
        name = mine.get("name", "")
        if mine.get("hidden"):
            hidden.append({"id": row["id"], "title": name or row["title"]})
            continue
        counts[row["state"]] += 1
        goal = mine.get("goal", "")
        details = [list(detail) for detail in details_of(row)]
        if goal:
            # The person's own goal stands in for the session's, and shows on a quiet tile too.
            details = [["Goal", goal]] + [detail for detail in details if detail[0] != "Goal"]
        text = recent.text(row["id"], now) if recent is not None else ""
        if text:
            # "Last" is the first line of the same words.
            details = [detail for detail in details if detail[0] != "Last"]
        rows.append({
            "id": row["id"], "title": name or row["title"], "state": row["state"], "glyph": GLYPH[row["state"]], "words": row["words"], "time": row["time"],
            "details": details, "avatar": head_svg(row["id"], row["state"]), "nick": nicks[row["id"]], "recent": text,
            "note": mine.get("note", ""), "isPinned": mine.get("pinned") is True,
            # For the editor: what the person set, and what the session says without it.
            "name": name, "goal": goal, "ownTitle": row["title"], "ownGoal": row["goal"],
        })
    words = counts_words(counts)
    if counts["needs"] > 0:
        title = "▲ %d %s · Sessions" % (counts["needs"], state_word("needs", counts["needs"]))
    else:
        title = "Sessions · " + re.sub("[▲◐✓✕] ", "", words)
    return {"title": title, "counts": words, "needs": counts["needs"], "clock": clock, "rows": rows, "hidden": hidden, "hasOrder": len(order) > 0, "canEdit": edits is not None}


PAGE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sessions</title>
<style>
:root { color-scheme: light dark; --bg: #f6f5f2; --card: #ffffff; --ink: #1d1c1a; --dim: #6f6c66; --line: #e4e1da; --well: #f1efea;
  --needs: #a15c00; --working: #1f5fbf; --ready: #1e7a3c; --failed: #b3261e; --needs-bg: #fff4dc; --note: #fbf3c7; --focus: #1f5fbf; }
@media (prefers-color-scheme: dark) { :root { --bg: #16171b; --card: #1f2126; --ink: #ecebe7; --dim: #9a9892; --line: #2e3138; --well: #17181c;
  --needs: #f5b83d; --working: #7fb2ff; --ready: #6fd08c; --failed: #ff8a80; --needs-bg: #33290f; --note: #3a3413; --focus: #7fb2ff; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1280px; margin: 0 auto; padding: 20px 16px 32px; }
header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; margin-bottom: 14px; }
h1 { font-size: 18px; margin: 0; }
#counts { color: var(--dim); }
#rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); align-items: start; }
.tile { display: flex; flex-direction: column; gap: 8px; min-width: 0; background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 12px; }
.tile.needs { border-color: var(--needs); background: var(--needs-bg); }
.tile.offline { opacity: .65; }
.tile.dragging { opacity: .4; }
.tile.over { outline: 2px dashed var(--focus); outline-offset: 2px; }
.head { display: flex; gap: 10px; align-items: flex-start; }
.head img { width: 48px; height: 36px; flex: none; image-rendering: pixelated; }
.who { min-width: 0; flex: 1; }
.top { display: flex; gap: 6px; align-items: baseline; }
.name { font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status { color: var(--dim); overflow-wrap: anywhere; }
.glyph { flex: none; width: 1.1em; text-align: center; color: var(--dim); }
.pin { flex: none; font-size: 12px; color: var(--dim); border: 1px solid var(--line); border-radius: 999px; padding: 0 7px; }
.needs .glyph, .needs .status { color: var(--needs); } .working .glyph { color: var(--working); }
.ready .glyph { color: var(--ready); } .failed .glyph, .failed .status { color: var(--failed); }
.needs .status, .failed .status { font-weight: 600; }
.detail { display: flex; gap: 8px; color: var(--dim); }
.detail b { font-weight: 400; flex: none; width: 2.6em; }
.detail span { min-width: 0; overflow-wrap: anywhere; }
.detail.Goal span { color: var(--ink); } .detail.Asks span { color: var(--needs); font-weight: 600; }
.recent { margin: 0; }
.recent b, .note b { display: block; font-size: 12px; font-weight: 600; color: var(--dim); margin-bottom: 2px; }
.recent p { margin: 0; background: var(--well); border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 11.5em; overflow: auto; font-size: 14px; }
.note p { margin: 0; background: var(--note); border-radius: 8px; padding: 6px 10px; white-space: pre-wrap; overflow-wrap: anywhere; }
.acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; }
button { font: inherit; font-size: 13px; color: var(--ink); background: transparent; border: 1px solid var(--line); border-radius: 7px; padding: 3px 10px; cursor: pointer; }
button:hover { border-color: var(--dim); }
button.primary { background: var(--ink); color: var(--card); border-color: var(--ink); }
button.link { border: 0; padding: 0; color: var(--focus); text-decoration: underline; font-size: inherit; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.grip { cursor: grab; color: var(--dim); border: 0; padding: 0 4px; font-size: 16px; line-height: 1; }
form { display: grid; gap: 8px; }
label { display: grid; gap: 2px; font-size: 12px; color: var(--dim); }
input, textarea { font: inherit; color: var(--ink); background: var(--well); border: 1px solid var(--line); border-radius: 7px; padding: 5px 8px; width: 100%; }
textarea { resize: vertical; min-height: 4.2em; }
#empty, footer { color: var(--dim); } footer { margin-top: 16px; font-size: 13px; display: flex; flex-wrap: wrap; gap: 4px 14px; }
#lost, #failed { color: var(--failed); }
</style>
</head>
<body>
<main>
<header><h1>Sessions</h1><span id="counts"></span></header>
<p id="empty" hidden>No session on this machine right now.</p>
<ul id="rows"></ul>
<footer>
<span id="clock"></span>
<span id="hidden" hidden></span>
<button class="link" id="reorder" hidden>Use the board's order</button>
<span id="failed" hidden>That change was not saved.</span>
<span id="lost" hidden>The board's program has stopped. Start it again to see new changes.</span>
</footer>
</main>
<script>
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
const button = (text, act, cls) => { const node = el('button', cls, text); node.type = 'button'; node.addEventListener('click', act); return node; };
let board = null;
let editing = null;   // the id of the tile whose editor is open
let dragging = null;  // the id of the tile being dragged

async function send(change) {
  try {
    const reply = await fetch('edits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) });
    $('failed').hidden = reply.ok;
  } catch (error) {
    $('failed').hidden = false;
  }
  await look(true);
}

function editor(row) {
  const form = el('form');
  const field = (text, node, value, hint) => { const label = el('label', '', text); node.value = value; if (hint) node.placeholder = hint; label.append(node); form.append(label); return node; };
  const name = field('Name', el('input'), row.name, row.ownTitle);
  name.maxLength = 60;
  const goal = field('Goal', el('input'), row.goal, row.ownGoal || 'What this session is for');
  goal.maxLength = 160;
  const note = field('Your note', el('textarea'), row.note, 'Only on this board');
  note.maxLength = 500;
  const acts = el('div', 'acts');
  const save = el('button', 'primary', 'Save');
  save.type = 'submit';
  acts.append(save, button('Cancel', () => { editing = null; draw(board); }),
    button('Clear my edits', () => { editing = null; send({ id: row.id, reset: true }); }));
  form.append(acts);
  form.addEventListener('submit', event => { event.preventDefault(); editing = null; send({ id: row.id, set: { name: name.value, goal: goal.value, note: note.value } }); });
  form.addEventListener('keydown', event => { if (event.key === 'Escape') { editing = null; draw(board); } });
  setTimeout(() => name.focus(), 0);
  return form;
}

function tile(row, canEdit) {
  const item = el('li', 'tile ' + row.state);
  item.dataset.id = row.id;
  const head = el('div', 'head');
  const face = el('img');
  face.alt = '';
  face.draggable = false;
  face.src = 'data:image/svg+xml,' + encodeURIComponent(row.avatar);
  const who = el('div', 'who');
  const top = el('div', 'top');
  top.append(el('span', 'glyph', row.glyph), el('span', 'name', row.nick));
  if (row.isPinned) top.append(el('span', 'pin', 'Pinned'));
  who.append(top, el('div', 'title', row.title), el('div', 'status', row.words + ' ' + row.time));
  head.append(face, who);
  if (canEdit) {
    const grip = el('button', 'grip', '⠿');
    grip.type = 'button';
    grip.title = 'Drag to move this tile';
    grip.setAttribute('aria-label', 'Drag to move ' + row.title);
    head.append(grip);
  }
  item.append(head);
  if (editing === row.id) { item.append(editor(row)); return item; }
  for (const [label, text] of row.details) {
    const line = el('div', 'detail ' + label);
    line.append(el('b', '', label), el('span', '', text));
    item.append(line);
  }
  if (row.recent) {
    const recent = el('div', 'recent');
    recent.append(el('b', '', 'Claude, most recently'), el('p', '', row.recent));
    item.append(recent);
  }
  if (row.note) {
    const note = el('div', 'note');
    note.append(el('b', '', 'Your note'), el('p', '', row.note));
    item.append(note);
  }
  if (canEdit) {
    const acts = el('div', 'acts');
    acts.append(button('Edit', () => { editing = row.id; draw(board); }),
      button(row.isPinned ? 'Unpin' : 'Pin', () => send({ id: row.id, set: { pinned: !row.isPinned } })),
      button('Hide', () => send({ id: row.id, set: { hidden: true } })));
    item.append(acts);
    item.draggable = true;
    item.addEventListener('dragstart', event => { dragging = row.id; item.classList.add('dragging'); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', row.title); });
    item.addEventListener('dragend', () => { dragging = null; draw(board); });
    item.addEventListener('dragover', event => { if (dragging && dragging !== row.id) { event.preventDefault(); item.classList.add('over'); } });
    item.addEventListener('dragleave', () => item.classList.remove('over'));
    item.addEventListener('drop', event => {
      event.preventDefault();
      if (!dragging || dragging === row.id) return;
      const ids = board.rows.map(one => one.id).filter(id => id !== dragging);
      ids.splice(ids.indexOf(row.id), 0, dragging);
      dragging = null;
      send({ order: ids });
    });
  }
  return item;
}

function draw(next) {
  board = next;
  document.title = board.title;
  $('counts').textContent = board.counts;
  $('clock').textContent = 'Updated ' + board.clock;
  $('empty').hidden = board.rows.length > 0;
  if (editing && !board.rows.some(row => row.id === editing)) editing = null;
  $('rows').replaceChildren(...board.rows.map(row => tile(row, board.canEdit)));
  const hidden = $('hidden');
  hidden.hidden = board.hidden.length === 0;
  hidden.replaceChildren(document.createTextNode(board.hidden.length + ' hidden: '),
    ...board.hidden.flatMap((one, at) => [at ? document.createTextNode(', ') : '', button(one.title, () => send({ id: one.id, set: { hidden: false } }), 'link')]));
  $('reorder').hidden = !board.hasOrder;
}
$('reorder').addEventListener('click', () => send({ order: null }));

async function look(isForced) {
  // An open editor or a tile in the hand is not redrawn under the person.
  if (!isForced && (editing || dragging)) return;
  try {
    const reply = await fetch('board.json', { cache: 'no-store' });
    if (!reply.ok) throw new Error(String(reply.status));
    const next = await reply.json();
    if (!isForced && (editing || dragging)) return;
    draw(next);
    $('lost').hidden = true;
  } catch (error) {
    $('lost').hidden = false;
  }
}
look();
setInterval(look, 2000);
</script>
</body>
</html>
"""

WEB_PORT = 8765
# What the page may load: its own style and script, images it builds itself, and this program.
PAGE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'"


def is_own_host(host, port):
    """Whether a request names this program as this computer does: a page on another site that points a name here does not."""
    return host in ("127.0.0.1:%d" % port, "localhost:%d" % port)


def is_own_origin(origin, port):
    """Whether a change comes from this board's own page: another site's page, or no page at all, may change nothing."""
    return origin in ("http://127.0.0.1:%d" % port, "http://localhost:%d" % port)


def make_server(folder, port, edits=None, recent=None):
    """The page's server on 127.0.0.1, at `port` or the next free one of ten.

    It answers the page and the board, takes the page's own edits when `edits` is given, and nothing else.
    """
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    class Handler(BaseHTTPRequestHandler):
        server_version = "pulse-watch"
        sys_version = ""

        def answer(self, status, kind="text/plain; charset=utf-8", body=""):
            data = body.encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", PAGE_POLICY)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)

        def is_own(self):
            return is_own_host(self.headers.get("Host", ""), self.server.server_address[1])

        def do_GET(self):
            if not self.is_own():
                self.answer(403, body="This board answers this computer only.\n")
            elif self.path == "/":
                self.answer(200, "text/html; charset=utf-8", PAGE)
            elif self.path == "/board.json":
                now = time.time() * 1000
                self.answer(200, "application/json; charset=utf-8", json.dumps(board_data(read_files(folder, now), now, time.strftime("%H:%M:%S"), edits, recent)))
            else:
                self.answer(404, body="Not found.\n")

        do_HEAD = do_GET

        def do_POST(self):
            port = self.server.server_address[1]
            if not self.is_own() or not is_own_origin(self.headers.get("Origin", ""), port):
                self.answer(403, body="This board takes changes from its own page only.\n")
                return
            if self.path != "/edits" or edits is None:
                self.answer(404, body="Not found.\n")
                return
            if self.headers.get("Content-Type", "").split(";")[0].strip().lower() != "application/json":
                self.answer(415, body="A change is JSON.\n")
                return
            try:
                length = int(self.headers.get("Content-Length", ""))
            except ValueError:
                length = -1
            if not 0 < length <= EDIT_BYTES:
                self.answer(413, body="A change is at most %d bytes.\n" % EDIT_BYTES)
                return
            try:
                change = json.loads(self.rfile.read(length).decode("utf-8"))
                now = time.time() * 1000
                is_taken = edits.apply(change, now, [file["id"] for file in read_files(folder, now)])
            except (ValueError, UnicodeError):
                is_taken = False
            except OSError:
                self.answer(500, body="The change could not be saved.\n")
                return
            self.answer(204 if is_taken else 400, body="" if is_taken else "Not a change this board takes.\n")

        def log_message(self, *_):
            # A request every two seconds: nothing worth a line.
            pass

    last = None
    for at in range(port, port + 10):
        try:
            return ThreadingHTTPServer(("127.0.0.1", at), Handler)
        except OSError as error:
            last = error
    raise last


def serve(folder, port, is_opening, has_transcripts=True):
    # Beside the folder of status files: ~/.claude/session-pulse/board-edits.json, and ~/.claude/projects.
    home = os.path.dirname(os.path.abspath(folder))
    edits = Edits(os.path.join(home, "board-edits.json"))
    recent = Recent(os.path.join(os.path.dirname(home), "projects")) if has_transcripts else None
    try:
        server = make_server(folder, port, edits, recent)
    except OSError as error:
        sys.stderr.write("pulse-watch: no free port from %d to %d (%s). Try --port with another number.\n" % (port, port + 9, error))
        return 1
    address = "http://127.0.0.1:%d/" % server.server_address[1]
    print("The board is at %s (this computer only). Ctrl+C stops it." % address, flush=True)
    if is_opening:
        try:
            import webbrowser
            webbrowser.open(address)
        except Exception:
            # No browser to open: the address above is enough.
            pass
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


# ---------------------------------------------------------------------------
# The program
# ---------------------------------------------------------------------------


def read_files(folder, now):
    """Every status file in the folder: regular files named for a session id, never a link."""
    try:
        names = sorted(os.listdir(folder))
    except OSError:
        return []
    files = []
    for name in names:
        if not LIVE_NAME.match(name):
            continue
        path = os.path.join(folder, name)
        try:
            stat = os.lstat(path)
            if not os.path.isfile(path) or os.path.islink(path) or stat.st_size == 0 or stat.st_size > MAX_BYTES:
                continue
            with open(path, "r", encoding="utf-8") as handle:
                file = parse_file(handle.read(), now)
        except (OSError, UnicodeError):
            # Removed or half written between the listing and the read: the next look has it.
            continue
        # A file names the session it is for: one that names another is not that session's.
        if file is not None and file["id"] + ".json" == name:
            files.append(file)
    return files


def terminal_size():
    try:
        size = os.get_terminal_size(sys.stdout.fileno())
        return size.columns, size.lines
    except (OSError, ValueError):
        return 80, 24


class Keys:
    """Single key presses without Enter, where the system has a way; the terminal is put back on leaving."""

    def __init__(self):
        self.saved = None
        self.fd = None
        self.windows = None

    def __enter__(self):
        if not sys.stdin.isatty():
            return self
        try:
            import termios
            import tty
            self.fd = sys.stdin.fileno()
            self.saved = termios.tcgetattr(self.fd)
            tty.setcbreak(self.fd)
        except ImportError:
            try:
                import msvcrt
                self.windows = msvcrt
            except ImportError:
                pass
        return self

    def __exit__(self, *_):
        if self.saved is not None:
            import termios
            termios.tcsetattr(self.fd, termios.TCSADRAIN, self.saved)

    def wait(self, seconds):
        """Waits up to `seconds`; the key pressed in that time, or ''."""
        if self.saved is not None:
            import select
            ready, _, _ = select.select([self.fd], [], [], seconds)
            return os.read(self.fd, 16).decode("utf-8", "ignore") if ready else ""
        if self.windows is not None:
            until = time.time() + seconds
            while time.time() < until:
                if self.windows.kbhit():
                    return self.windows.getwch()
                time.sleep(0.05)
            return ""
        time.sleep(seconds)
        return ""


def main(argv):
    if "--help" in argv or "-h" in argv:
        print(HELP)
        return 0
    folder = os.path.join(os.path.expanduser("~"), ".claude", "session-pulse", "live")
    if "--dir" in argv and argv.index("--dir") + 1 < len(argv):
        folder = argv[argv.index("--dir") + 1]
    if "--web" in argv:
        port = WEB_PORT
        if "--port" in argv and argv.index("--port") + 1 < len(argv):
            try:
                port = int(argv[argv.index("--port") + 1])
            except ValueError:
                port = -1
            if not 1024 <= port <= 65525:
                sys.stderr.write("pulse-watch: --port takes a number from 1024 to 65525.\n")
                return 2
        return serve(folder, port, "--no-open" not in argv, "--no-transcripts" not in argv)
    is_once = "--once" in argv
    has_bell = "--bell" in argv
    is_terminal = sys.stdout.isatty()
    has_color = is_terminal and "--no-color" not in argv and "NO_COLOR" not in os.environ
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
    if os.name == "nt" and is_terminal:
        # Turns on the escape codes in a Windows console that has them off.
        os.system("")

    if is_once or not is_terminal:
        now = time.time() * 1000
        lines, _, _ = board_text(read_files(folder, now), now, terminal_size()[0], 10 ** 9, has_color)
        sys.stdout.write("\n".join(lines) + "\n")
        return 0

    def leave(*_):
        raise KeyboardInterrupt

    for name in ("SIGTERM", "SIGHUP"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), leave)

    last_needs = 0
    last_title = ""
    sys.stdout.write("\x1b[?1049h\x1b[?25l")
    try:
        with Keys() as keys:
            while True:
                now = time.time() * 1000
                columns, rows = terminal_size()
                foot = time.strftime("%H:%M:%S") + " · q quits"
                lines, title, needs = board_text(read_files(folder, now), now, columns, rows, has_color, foot)
                out = "\x1b[H" + "".join(line + "\x1b[K\r\n" for line in lines[: rows - 1]) + "\x1b[J"
                if title != last_title:
                    out += "\x1b]0;%s\x07" % title_safe(title)
                    last_title = title
                if has_bell and needs > last_needs:
                    out += "\x07"
                last_needs = needs
                sys.stdout.write(out)
                sys.stdout.flush()
                key = keys.wait(REFRESH_S)
                if key in ("q", "Q", "\x03"):
                    break
    except KeyboardInterrupt:
        pass
    finally:
        # Back to the screen as it was, with the cursor.
        sys.stdout.write("\x1b[?25h\x1b[?1049l")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
