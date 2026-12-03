#!/usr/bin/env python3
"""pulse-watch: the session-pulse board in a terminal window of its own.

It needs no Claude Code session: it reads the status files the sessions write
(~/.claude/session-pulse/live), draws them every two seconds, and writes nothing:
no file, no network, no model call. Python 3.8 or later, standard library only.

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

  --once       print the board once and exit
  --bell       ring the terminal bell when another session starts to wait on you
  --no-color   plain text, no avatars (also when NO_COLOR is set or the output is not a terminal)
  --dir        the folder of status files (default: ~/.claude/session-pulse/live)

Keys: q or Ctrl+C quits. It only reads the status files; it writes and sends nothing."""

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
