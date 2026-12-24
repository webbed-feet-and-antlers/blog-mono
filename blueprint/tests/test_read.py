"""declared_at(): the function or class that starts on a line of a file, and its docstring."""

from blueprint.read import declared_at

LIB = '''"""Helpers."""


def greet(name):
    """Say hello.

    At length.
    """
    return "hi " + name


class Greeter:
    """Greets."""

    def hi(self):
        return greet("you")
'''


def test_a_function_is_found_by_the_line_it_starts_on_with_its_whole_docstring():
    found = declared_at("svc/lib.py", LIB, 4)

    assert (found.kind, found.doc, found.end_line) == ("function", "Say hello.\n\nAt length.", 9)


def test_a_class_and_its_methods_are_told_apart():
    greeter = declared_at("svc/lib.py", LIB, 12)

    assert (greeter.kind, greeter.doc, greeter.end_line) == ("class", "Greets.", 16)
    method = declared_at("svc/lib.py", LIB, 15)
    assert (method.kind, method.doc, method.end_line) == ("method", "", 16)


def test_a_decorated_function_is_found_by_its_def_line_not_its_decorator():
    text = '@router.get("/x")\ndef get_x():\n    """Get."""\n    return 1\n'

    found = declared_at("routes.py", text, 2)

    assert (found.kind, found.doc, found.end_line) == ("function", "Get.", 4)
    assert declared_at("routes.py", text, 1) is None


def test_a_line_with_nothing_starting_on_it_finds_nothing():
    assert declared_at("svc/lib.py", LIB, 3) is None
    assert declared_at("svc/lib.py", LIB, 5) is None, "inside a function, not at its start"
    assert declared_at("svc/lib.py", LIB, 99) is None


def test_a_function_with_no_docstring_does_not_take_the_one_above_it():
    text = 'def a():\n    """A."""\n\n\ndef b():\n    return 1\n'

    assert declared_at("x.py", text, 5).doc == ""


def test_typescript_is_read_from_the_comment_right_above_it():
    text = "/** Fetch a thing.\n * Still fetching.\n */\nexport function fetchThing(id: string) {\n  return id;\n}\n"

    found = declared_at("web/api.ts", text, 4)

    assert (found.kind, found.doc, found.end_line) == ("function", "Fetch a thing.\nStill fetching.", None)


def test_a_typescript_class_is_a_class_and_a_line_comment_is_a_docstring_too():
    text = "// A thing.\nexport class Thing {\n  run() {}\n}\n"

    assert declared_at("t.ts", text, 2).kind == "class"
    assert declared_at("t.ts", text, 2).doc == "A thing."


def test_python_that_does_not_parse_is_read_like_typescript():
    text = "# Does things.\ndef broken(:\n"

    found = declared_at("x.py", text, 2)

    assert (found.kind, found.doc) == ("function", "Does things.")


def test_a_gap_between_the_comment_and_the_code_ends_the_docstring():
    text = "// About something else.\n\nexport function f() {}\n"

    assert declared_at("t.ts", text, 3).doc == ""
