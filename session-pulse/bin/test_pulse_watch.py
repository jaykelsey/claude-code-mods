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
        self.assertEqual(board["rows"][0], dict(board["rows"][0], state="needs", glyph="▲", words="Answer a question", time="waited 6m",
                                                details=[["Goal", "Move invoice export to the queue"], ["Asks", "Which queue library?"]]))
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
                self.assertEqual(get("/", method="POST")[0].status, 501)
            finally:
                first.shutdown()
                first.server_close()
                thread.join(5)


if __name__ == "__main__":
    unittest.main()
