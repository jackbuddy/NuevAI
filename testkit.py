"""A tiny shared harness for the offline tests: PASS/FAIL lines, a failure count and an exit code. No framework, no network."""
import sys


class Checker:
    def __init__(self, title: str = ""):
        self.title, self.n, self.failed = title, 0, []

    def check(self, name: str, ok, detail: str = ""):
        self.n += 1
        if not ok:
            self.failed.append(name)
        print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  [{str(detail)[:300]}]"), flush=True)

    def raises(self, name: str, fn, exc=Exception):
        try:
            fn()
        except exc:
            return self.check(name, True)
        except Exception as e:                       # the wrong kind of error is a failure too
            return self.check(name, False, f"raised {type(e).__name__}: {e}")
        self.check(name, False, "did not raise")

    def done(self):
        print(f"{self.n - len(self.failed)}/{self.n} passed" + (f"; FAILED: {self.failed}" if self.failed else ""), flush=True)
        sys.exit(1 if self.failed else 0)
