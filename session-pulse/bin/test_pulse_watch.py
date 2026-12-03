"""Tests for pulse-watch.py. Run: python3 session-pulse/bin/test_pulse_watch.py

The expected values are the mod's own: the look is the one pinned in hooks/avatar.test.ts and
companion/hooks/art.test.ts, and the rows are what the pane's code gives for the same files.
"""

import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PROGRAM = os.path.join(HERE, "pulse-watch.py")
spec = importlib.util.spec_from_file_location("pulse_watch", PROGRAM)
pw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pw)

T0 = 1800000000000


def record(ident, **more):
    one = {"v": 1, "id": ident, "beat": T0, "every": 2000, "project": "web-app", "state": "idle", "since": T0 - 60000, "words": "Idle"}
    one.update(more)
    return one


RECORDS = [
    record("p1", state="working", words="Running Edit", title="Docs site", goal="Rewrite the install guide", now="Editing quickstart.md", since=T0 - 120000),
    record("p2", state="needs", words="Answer a question", title="Billing API", goal="Move invoice export to the queue", ask="Which queue library?", since=T0 - 360000),
    record("p3", state="ready", words="Ready", title="Data pipeline", goal="Find why the load doubles rows", last="Fixed the join", since=T0 - 660000),
    record("p4", title="Old notes", goal="Tidy the notes"),
    record("gone", title="Mobile app", beat=T0 - 3600000, since=T0 - 7200000),
]


def files(records=RECORDS, now=T0):
    return [pw.parse_file(json.dumps(one), now) for one in records]


def plain(line):
    return re.sub(r"\x1b\[[0-9;]*m", "", line)


class Look(unittest.TestCase):
    def test_the_look_is_the_one_the_mods_draw(self):
        key, colors = pw.look_of("0199f2c4-7b1e-7c3a-9d2f-000000000001")
        self.assertEqual(key, "5.6.5.0")
        self.assertEqual(colors, {"h": "#5a5f6e", "H": "#9aa1b3", "c": "#4fb8b8", "C": "#338a8a", "p": "#f4f4f5", "s": "#eab890", "S": "#c98e69", "b": "#e79a8a"})
        self.assertEqual(pw.look_of("")[0], "0.0.0.0")

    def test_an_avatar_is_eight_cells_a_line_and_differs_between_sessions(self):
        for lines in (1, 2, 3):
            face = pw.avatar_text("p1", "working", lines)
            self.assertEqual(len(face), lines)
            for row in face:
                self.assertEqual(len(plain(row)), pw.MINI_WIDTH)
        self.assertNotEqual(pw.avatar_text("p1", "working", 3), pw.avatar_text("p2", "working", 3))
        self.assertNotEqual(pw.avatar_text("p1", "working", 3), pw.avatar_text("p1", "offline", 3))


class Board(unittest.TestCase):
    def test_plain_text_every_session_in_the_boards_order(self):
        lines, title, needs = pw.board_text(files(), T0, 60, 40, False)
        self.assertEqual(lines, [
            "Sessions  ▲ 1 needs you · ◐ 1 working · ✓ 1 ready",
            "",
            "▲ Billing API                    Answer a question waited 6m",
            "  Goal Move invoice export to the queue",
            "  Asks Which queue library?",
            "",
            "◐ Docs site                                  Running Edit 2m",
            "  Goal Rewrite the install guide",
            "  Now Editing quickstart.md",
            "",
            "✓ Data pipeline                                Ready 11m ago",
            "  Goal Find why the load doubles rows",
            "  Last Fixed the join",
            "",
            "○ Old notes                                          Idle 1m",
            "",
            "◌ Mobile app                                      Offline 1h",
            "",
        ])
        self.assertEqual((title, needs), ("▲ 1 needs you · Sessions", 1))

    def test_no_line_is_wider_than_the_window(self):
        for columns in (20, 31, 47, 48, 80, 200):
            for has_color in (False, True):
                lines, _, _ = pw.board_text(files(), T0, columns, 60, has_color, "12:00:00 · q quits")
                for line in lines:
                    self.assertLessEqual(len(plain(line)), columns, line)

    def test_avatars_with_colour_and_room_and_the_same_words(self):
        bare, _, _ = pw.board_text(files(), T0, 70, 40, False)
        drawn, _, _ = pw.board_text(files(), T0, 70 + pw.MINI_WIDTH + 1, 40, True)
        self.assertEqual([plain(line)[pw.MINI_WIDTH + 1:] for line in drawn[2:]], bare[2:])
        narrow, _, _ = pw.board_text(files(), T0, 47, 40, True)
        self.assertFalse(any("▀" in line or "▄" in line for line in narrow))

    def test_what_does_not_fit_is_counted_above_the_foot(self):
        lines, _, _ = pw.board_text(files(), T0, 60, 16, False, "12:00:00 · q quits")
        self.assertLessEqual(len(lines), 16)
        self.assertEqual(lines[-3:], ["+1 ready, 1 idle, 1 offline", "", "12:00:00 · q quits"])
        self.assertIn("✓ 1 ready", lines[0])

    def test_closed_and_day_old_files_are_left_out(self):
        gone = files([record("shut", closed=True), record("old", beat=T0 - 25 * 3600000)])
        lines, title, needs = pw.board_text(gone, T0, 60, 30, False)
        self.assertEqual(lines, ["Sessions  nothing running", "", "No session on this machine right now."])
        self.assertEqual((title, needs), ("Sessions · nothing running", 0))


class Files(unittest.TestCase):
    def test_what_is_not_a_status_file_is_not_read(self):
        for text in ("", "{", "[]", '{"v":2,"id":"a","state":"idle","beat":1,"since":1,"every":1}', '{"v":1,"id":"../a","state":"idle","beat":1,"since":1,"every":1}',
                     '{"v":1,"id":"a","state":"gone","beat":1,"since":1,"every":1}', '{"v":1,"id":"a","state":"idle","beat":1,"since":1,"every":0}'):
            self.assertIsNone(pw.parse_file(text, T0), text)

    def test_words_are_cleaned_and_cut_and_a_future_beat_is_cut_back(self):
        file = pw.parse_file(json.dumps(record("a", title="a\u0007b‮c" + "x" * 100, beat=T0 + 10 ** 9, since=T0 + 10 ** 9)), T0)
        self.assertTrue(file["title"].startswith("a b c"))
        self.assertEqual(len(file["title"]), pw.TITLE_CHARS)
        self.assertEqual(file["beat"], T0 + pw.SKEW_MS)
        self.assertEqual(pw.title_safe("a\x07b\x1bc"), "a b c")

    def test_the_program_reads_a_folder_once_and_touches_nothing(self):
        with tempfile.TemporaryDirectory() as folder:
            now = int(__import__("time").time() * 1000)
            for one in RECORDS[:2]:
                one = dict(one, beat=now, since=now - 120000)
                with open(os.path.join(folder, one["id"] + ".json"), "w", encoding="utf-8") as handle:
                    json.dump(one, handle)
            with open(os.path.join(folder, "notes.txt"), "w") as handle:
                handle.write("not a status file")
            # A file that names another session is not that session's.
            with open(os.path.join(folder, "p9.json"), "w") as handle:
                json.dump(dict(RECORDS[0], beat=now), handle)
            before = sorted(os.listdir(folder))
            out = subprocess.run([sys.executable, PROGRAM, "--once", "--dir", folder], capture_output=True, text=True, encoding="utf-8", check=True).stdout
            self.assertIn("Billing API", out)
            self.assertEqual(out.count("Docs site"), 1)
            self.assertNotIn("\x1b", out)
            self.assertEqual(sorted(os.listdir(folder)), before)


class Web(unittest.TestCase):
    def test_the_board_for_the_page_has_every_session_in_order_with_its_avatar(self):
        board = pw.board_data(files(), T0, "12:00:00")
        self.assertEqual([row["title"] for row in board["rows"]], ["Billing API", "Docs site", "Data pipeline", "Old notes", "Mobile app"])
        self.assertEqual(board["rows"][0], dict(board["rows"][0], id="p2", state="needs", glyph="▲", words="Answer a question", time="waited 6m",
                                                details=[["Goal", "Move invoice export to the queue"], ["Asks", "Which queue library?"]],
                                                recent="", note="", isPinned=False, name="", goal="", nick=pw.nick_of("p2")))
        # A nickname is two short words, the same for a session every time, and its first word goes with the avatar's hoodie.
        self.assertEqual(pw.nick_of("0199f2c4-7b1e-7c3a-9d2f-000000000001"), pw.nick_of("0199f2c4-7b1e-7c3a-9d2f-000000000001"))
        self.assertEqual(pw.nick_of("0199f2c4-7b1e-7c3a-9d2f-000000000001").split()[0], pw.NICK_FIRST[6])
        self.assertEqual(len({pw.nick_of("session-%d" % at) for at in range(5000)}), len(pw.NICK_FIRST) * len(pw.NICK_SECOND))
        # Two sessions on one board never share a name: the later id moves on to the next animal, with its hoodie's word kept.
        self.assertEqual(pw.nick_of("p5"), pw.nick_of("demo-docs"))
        both = pw.nicks_of(["p5", "demo-docs"])
        self.assertEqual((both["demo-docs"], both["p5"]), (pw.nick_of("demo-docs"), pw.nick_of("p5", 1)))
        self.assertEqual(len(set(pw.nicks_of("session-%d" % at for at in range(30)).values())), 30)
        self.assertEqual(len(set(pw.NICK_FIRST)), len(pw.HOODIE))
        self.assertEqual((board["hidden"], board["hasOrder"], board["canEdit"]), ([], False, False))
        self.assertEqual((board["title"], board["counts"], board["needs"], board["clock"]), ("▲ 1 needs you · Sessions", "▲ 1 needs you · ◐ 1 working · ✓ 1 ready", 1, "12:00:00"))
        self.assertEqual(board["rows"][3]["details"], [])

    def test_an_avatar_is_a_small_image_of_sprite_pixels_only(self):
        seen = set()
        for state in pw.ORDER:
            image = pw.head_svg("p1", state)
            seen.add(image)
            self.assertTrue(re.fullmatch(r'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 12" shape-rendering="crispEdges">(<rect x="\d+" y="\d+" width="\d+" height="1" fill="#[0-9a-f]{6}"/>)+</svg>', image), state)
            self.assertLess(len(image), 6000)
        # Idle and waiting share the companion's resting face.
        self.assertEqual(len(seen), 5)
        self.assertNotEqual(pw.head_svg("p1", "idle"), pw.head_svg("p2", "idle"))
        self.assertIn('fill="%s"' % pw.look_of("p1")[1]["h"], pw.head_svg("p1", "idle"))

    def test_a_sessions_words_reach_the_page_as_data_and_the_page_writes_them_as_text(self):
        board = pw.board_data(files([record("x", state="working", title="<img src=x onerror=alert(1)>", goal="</script><b>bold")]), T0)
        self.assertEqual(board["rows"][0]["title"], "<img src=x onerror=alert(1)>")
        self.assertNotIn("onerror", board["rows"][0]["avatar"])
        # The page builds every node with textContent and never with markup from the board.
        self.assertNotIn("innerHTML", pw.PAGE)
        self.assertNotIn("insertAdjacentHTML", pw.PAGE)
        self.assertNotIn("document.write", pw.PAGE)

    def test_only_this_computers_own_names_are_answered(self):
        self.assertTrue(pw.is_own_host("127.0.0.1:8765", 8765))
        self.assertTrue(pw.is_own_host("localhost:8765", 8765))
        for host in ("", "evil.example", "evil.example:8765", "127.0.0.1", "127.0.0.1:9999", "127.0.0.1.evil.example:8765"):
            self.assertFalse(pw.is_own_host(host, 8765), host)

    def test_the_server_answers_the_page_and_the_board_on_127_0_0_1_and_nothing_else(self):
        import http.client
        import threading
        with tempfile.TemporaryDirectory() as folder:
            now = int(__import__("time").time() * 1000)
            with open(os.path.join(folder, "p2.json"), "w", encoding="utf-8") as handle:
                json.dump(dict(RECORDS[1], beat=now, since=now - 120000), handle)
            with open(os.path.join(folder, "secret.txt"), "w") as handle:
                handle.write("not served")
            first = pw.make_server(folder, 18765)
            # A taken port: the next one is used.
            second = pw.make_server(folder, first.server_address[1])
            self.assertEqual(first.server_address[0], "127.0.0.1")
            self.assertNotEqual(second.server_address[1], first.server_address[1])
            second.server_close()
            port = first.server_address[1]
            thread = threading.Thread(target=first.serve_forever, daemon=True)
            thread.start()
            try:
                def get(path, host=None, method="GET"):
                    link = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                    link.request(method, path, headers={} if host is None else {"Host": host})
                    reply = link.getresponse()
                    body = reply.read().decode("utf-8")
                    link.close()
                    return reply, body
                reply, body = get("/")
                self.assertEqual((reply.status, reply.getheader("Content-Type")), (200, "text/html; charset=utf-8"))
                self.assertEqual(body, pw.PAGE)
                self.assertEqual(reply.getheader("Content-Security-Policy"), pw.PAGE_POLICY)
                self.assertEqual(reply.getheader("Cache-Control"), "no-store")
                self.assertIsNone(reply.getheader("Access-Control-Allow-Origin"))
                reply, body = get("/board.json")
                self.assertEqual(reply.status, 200)
                self.assertEqual([row["title"] for row in json.loads(body)["rows"]], ["Billing API"])
                for path in ("/secret.txt", "/p2.json", "/../secret.txt", "/board.json?x=1"):
                    self.assertEqual(get(path)[0].status, 404, path)
                self.assertEqual(get("/board.json", host="evil.example")[0].status, 403)
                self.assertEqual(get("/", host="evil.example:%d" % port)[0].status, 403)
                # A change with no page behind it is turned away, and with no edits given there is nowhere to send one.
                self.assertEqual(get("/", method="POST")[0].status, 403)
                self.assertEqual(get("/edits", method="POST")[0].status, 403)
            finally:
                first.shutdown()
                first.server_close()
                thread.join(5)


def transcript(folder, project, ident, lines):
    where = os.path.join(folder, "projects", project)
    os.makedirs(where, exist_ok=True)
    path = os.path.join(where, ident + ".jsonl")
    with open(path, "w", encoding="utf-8") as handle:
        for line in lines:
            handle.write((line if isinstance(line, str) else json.dumps(line)) + "\n")
    return path


def said(text, **more):
    return dict({"type": "assistant", "isSidechain": False, "message": {"role": "assistant", "content": [{"type": "text", "text": text}]}}, **more)


class Words(unittest.TestCase):
    def test_the_last_words_are_the_main_threads_last_text_not_a_helpers_a_tool_call_or_the_persons(self):
        with tempfile.TemporaryDirectory() as folder:
            path = transcript(folder, "-work-app", "p1", [
                said("An earlier answer."),
                {"type": "user", "isSidechain": False, "message": {"role": "user", "content": "the person's own words"}},
                said("The latest answer.\n\nWith a second paragraph."),
                said("A helper's words.", isSidechain=True),
                {"type": "assistant", "isSidechain": False, "message": {"role": "assistant", "content": [{"type": "tool_use", "name": "Bash", "input": {"command": "cat secrets"}}]}},
                {"type": "user", "isSidechain": False, "message": {"role": "user", "content": [{"type": "tool_result", "content": "tool output"}]}},
                '{"type":"assistant","message":{"content":[{"type":"text","text":"half a li',
            ])
            self.assertEqual(pw.last_words(path), "The latest answer.\n\nWith a second paragraph.")
            empty = transcript(folder, "-work-app", "p2", [{"type": "user", "message": {"role": "user", "content": "hi"}}, "not json"])
            self.assertEqual(pw.last_words(empty), "")

    def test_only_the_end_of_a_long_transcript_is_read(self):
        with tempfile.TemporaryDirectory() as folder:
            filler = said("x" * 1000)
            path = transcript(folder, "-work-app", "p1", [said("Far back.")] + [filler] * 400 + [said("At the end.")])
            self.assertGreater(os.path.getsize(path), pw.TAIL_BYTES)
            self.assertEqual(pw.last_words(path), "At the end.")

    def test_long_words_are_cut_and_made_safe_to_show(self):
        self.assertEqual(pw.tidy_text("a\x07b\u202ec\r\n\r\n\r\n\r\nd  \n\n"), "a b c\n\nd")
        cut = pw.tidy_text("y" * 2000)
        self.assertEqual((len(cut), cut[-1]), (pw.RECENT_CHARS, "…"))
        many = pw.tidy_text("\n".join("line %d" % at for at in range(40)))
        self.assertEqual(many.count("\n"), pw.RECENT_LINES - 1)
        self.assertTrue(many.endswith("…"))

    def test_a_sessions_transcript_is_found_by_its_id_and_read_again_only_when_it_changed(self):
        with tempfile.TemporaryDirectory() as folder:
            path = transcript(folder, "-work-app", "p1", [said("First.")])
            recent = pw.Recent(os.path.join(folder, "projects"))
            self.assertEqual(recent.text("p1", T0), "First.")
            self.assertEqual(recent.text("nobody", T0), "")
            # An id that is no session id is never made into a path.
            self.assertEqual(recent.text("../p1", T0), "")
            with open(path, "a", encoding="utf-8") as handle:
                handle.write(json.dumps(said("Second, and longer.")) + "\n")
            self.assertEqual(recent.text("p1", T0 + 2000), "Second, and longer.")
            # One that turns up later is found at the next look for it, ten seconds on.
            transcript(folder, "-work-other", "nobody", [said("Here now.")])
            self.assertEqual(recent.text("nobody", T0 + 2000), "")
            self.assertEqual(recent.text("nobody", T0 + 12000), "Here now.")


class Tiles(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.folder.name, "board-edits.json")
        self.edits = pw.Edits(self.path)
        self.live = [one["id"] for one in RECORDS]

    def tearDown(self):
        self.folder.cleanup()

    def names(self, **more):
        return [row["title"] for row in pw.board_data(files(), T0, "", self.edits, **more)["rows"]]

    def test_a_name_a_goal_and_a_note_show_on_the_tile_and_the_sessions_own_stay_known(self):
        self.assertTrue(self.edits.apply({"id": "p1", "set": {"name": " Docs  rewrite ", "goal": "Ship it by Friday", "note": "Ask Sam\r\n<b>x</b>\x07"}}, T0, self.live))
        row = next(row for row in pw.board_data(files(), T0, "", self.edits)["rows"] if row["id"] == "p1")
        self.assertEqual((row["title"], row["name"], row["ownTitle"]), ("Docs rewrite", "Docs rewrite", "Docs site"))
        self.assertEqual(row["details"], [["Goal", "Ship it by Friday"], ["Now", "Editing quickstart.md"]])
        self.assertEqual((row["goal"], row["ownGoal"], row["note"]), ("Ship it by Friday", "Rewrite the install guide", "Ask Sam\n<b>x</b>"))
        # An idle tile shows a goal the person gave it.
        self.edits.apply({"id": "p4", "set": {"goal": "Archive these"}}, T0, self.live)
        self.assertEqual(next(row for row in pw.board_data(files(), T0, "", self.edits)["rows"] if row["id"] == "p4")["details"], [["Goal", "Archive these"]])
        # Emptied, the session's own are back; cleared, the tile has no edits at all.
        self.edits.apply({"id": "p1", "set": {"name": "", "goal": ""}}, T0, self.live)
        self.assertEqual(self.edits.snapshot()[0]["p1"], {"note": "Ask Sam\n<b>x</b>", "at": T0})
        self.edits.apply({"id": "p1", "reset": True}, T0, self.live)
        self.assertNotIn("p1", self.edits.snapshot()[0])

    def test_pins_come_first_then_the_persons_order_then_the_boards(self):
        self.assertEqual(self.names(), ["Billing API", "Docs site", "Data pipeline", "Old notes", "Mobile app"])
        self.edits.apply({"order": ["p4", "p2", "nobody", "p4", "../x", 7]}, T0, self.live)
        self.assertEqual(self.edits.snapshot()[1], ["p4", "p2"])
        self.assertEqual(self.names(), ["Old notes", "Billing API", "Docs site", "Data pipeline", "Mobile app"])
        self.edits.apply({"id": "p3", "set": {"pinned": True}}, T0, self.live)
        board = pw.board_data(files(), T0, "", self.edits)
        self.assertEqual([row["title"] for row in board["rows"]], ["Data pipeline", "Old notes", "Billing API", "Docs site", "Mobile app"])
        self.assertTrue(board["rows"][0]["isPinned"] and board["hasOrder"] and board["canEdit"])
        self.edits.apply({"order": None}, T0, self.live)
        self.assertEqual(self.names(), ["Data pipeline", "Billing API", "Docs site", "Old notes", "Mobile app"])

    def test_a_hidden_tile_is_only_named_and_is_not_counted(self):
        self.edits.apply({"id": "p2", "set": {"hidden": True, "name": "Billing"}}, T0, self.live)
        board = pw.board_data(files(), T0, "", self.edits)
        self.assertEqual(board["hidden"], [{"id": "p2", "title": "Billing"}])
        self.assertNotIn("Billing", [row["title"] for row in board["rows"]])
        self.assertEqual((board["needs"], board["title"]), (0, "Sessions · 1 working · 1 ready"))
        self.edits.apply({"id": "p2", "set": {"hidden": False}}, T0, self.live)
        self.assertEqual(pw.board_data(files(), T0, "", self.edits)["needs"], 1)

    def test_claudes_latest_words_are_on_the_tile_in_place_of_the_last_line(self):
        transcript(self.folder.name, "-work-app", "p3", [said("Fixed the join.\n\nAll 42 tests pass.")])
        recent = pw.Recent(os.path.join(self.folder.name, "projects"))
        rows = {row["id"]: row for row in pw.board_data(files(), T0, "", self.edits, recent)["rows"]}
        self.assertEqual(rows["p3"]["recent"], "Fixed the join.\n\nAll 42 tests pass.")
        self.assertEqual(rows["p3"]["details"], [["Goal", "Find why the load doubles rows"]])
        # A session with no transcript keeps its lines as they were.
        self.assertEqual(rows["p1"]["recent"], "")
        self.assertEqual(pw.board_data(files(), T0)["rows"][2]["details"], [["Goal", "Find why the load doubles rows"], ["Last", "Fixed the join"]])

    def test_what_is_not_a_change_is_refused_and_nothing_is_written(self):
        for change in (None, [], "x", {}, {"id": "../x", "set": {"name": "a"}}, {"id": "p1"}, {"id": "p1", "set": "x"}, {"id": "p1", "set": {"words": "Ready"}},
                       {"id": "p1", "set": {"name": "a", "state": "ready"}}, {"order": "p1"}):
            self.assertFalse(self.edits.apply(change, T0, self.live), change)
        self.assertFalse(os.path.exists(self.path))

    def test_the_file_is_the_persons_alone_is_read_back_and_forgets_sessions_long_gone(self):
        self.edits.apply({"id": "p1", "set": {"name": "Docs", "note": "n" * 2000}}, T0, self.live)
        self.edits.apply({"id": "left", "set": {"note": "gone soon"}}, T0, self.live)
        self.edits.apply({"order": ["left", "p1"]}, T0, self.live)
        if os.name != "nt":
            self.assertEqual(os.stat(self.path).st_mode & 0o777, 0o600)
        again = pw.Edits(self.path)
        self.assertEqual(again.snapshot(), self.edits.snapshot())
        self.assertEqual(len(again.snapshot()[0]["p1"]["note"]), pw.NOTE_CHARS)
        # A month on, the session with no file is forgotten at the next save; the live one is kept.
        again.apply({"id": "p2", "set": {"pinned": True}}, T0 + pw.EDIT_KEEP_MS + 1, self.live)
        self.assertEqual((sorted(again.snapshot()[0]), again.snapshot()[1]), (["p1", "p2"], ["p1"]))
        # A file that is not this board's is read as no edits.
        with open(self.path, "w") as handle:
            handle.write('{"tiles": {"../x": {"name": "a"}, "p1": "x", "p2": {"name": 5, "pinned": "yes"}}, "order": 7}')
        self.assertEqual(pw.Edits(self.path).snapshot(), ({}, []))

    def test_only_the_boards_own_page_may_change_a_tile(self):
        import http.client
        import threading
        self.assertTrue(pw.is_own_origin("http://127.0.0.1:8765", 8765))
        for origin in ("", "null", "http://evil.example", "https://127.0.0.1:8765", "http://127.0.0.1:9", "http://127.0.0.1:8765.evil.example"):
            self.assertFalse(pw.is_own_origin(origin, 8765), origin)
        live = os.path.join(self.folder.name, "live")
        os.makedirs(live)
        now = int(__import__("time").time() * 1000)
        with open(os.path.join(live, "p2.json"), "w", encoding="utf-8") as handle:
            json.dump(dict(RECORDS[1], beat=now, since=now - 120000), handle)
        server = pw.make_server(live, 18775, self.edits)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        own = "http://127.0.0.1:%d" % port
        try:
            def post(body, path="/edits", **headers):
                link = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                sent = {"Origin": own, "Content-Type": "application/json"}
                sent.update(headers)
                link.request("POST", path, body=body.encode("utf-8"), headers={key: value for key, value in sent.items() if value is not None})
                reply = link.getresponse()
                reply.read()
                link.close()
                return reply.status
            change = json.dumps({"id": "p2", "set": {"name": "Billing"}})
            # Another site's page, a page with no origin, a form post, and a name that only points here.
            self.assertEqual(post(change, Origin="http://evil.example"), 403)
            self.assertEqual(post(change, Origin=None), 403)
            self.assertEqual(post(change, Host="evil.example:%d" % port), 403)
            self.assertEqual(post(change, **{"Content-Type": "text/plain"}), 415)
            self.assertEqual(post(change, **{"Content-Type": "application/x-www-form-urlencoded"}), 415)
            self.assertEqual(post(change, path="/board.json"), 404)
            self.assertEqual(post("x" * (pw.EDIT_BYTES + 1)), 413)
            self.assertEqual(post("{not json"), 400)
            self.assertEqual(post(json.dumps({"id": "p2", "set": {"state": "ready"}})), 400)
            self.assertFalse(os.path.exists(self.path))
            self.assertEqual(post(change), 204)
            self.assertEqual(self.edits.snapshot()[0]["p2"]["name"], "Billing")
            link = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            link.request("GET", "/board.json")
            self.assertEqual(json.loads(link.getresponse().read().decode("utf-8"))["rows"][0]["title"], "Billing")
            link.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join(5)

    def test_the_status_files_are_never_written(self):
        live = os.path.join(self.folder.name, "live")
        os.makedirs(live)
        with open(os.path.join(live, "p1.json"), "w", encoding="utf-8") as handle:
            json.dump(RECORDS[0], handle)
        def text():
            with open(os.path.join(live, "p1.json"), encoding="utf-8") as handle:
                return handle.read()
        before = text()
        self.edits.apply({"id": "p1", "set": {"name": "Renamed", "goal": "Mine", "hidden": True}}, T0, ["p1"])
        self.assertEqual(os.listdir(live), ["p1.json"])
        self.assertEqual(text(), before)


if __name__ == "__main__":
    unittest.main()
