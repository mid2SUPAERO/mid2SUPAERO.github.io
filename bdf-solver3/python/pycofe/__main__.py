"""python -m pycofe model.bdf   -> prints the F06-like report and the messages."""
import os
import sys

from . import run, file_resolver


def main():
    if len(sys.argv) < 2:
        print("usage: python -m pycofe model.bdf")
        return 1
    path = sys.argv[1]
    with open(path) as fh:
        r = run(fh.read(), resolver=file_resolver(os.path.dirname(os.path.abspath(path))))
    print(r.get("report", ""))
    for m in r["messages"]:
        print(m["level"].upper(), m["text"])
    return 0 if r["ok"] else 2


if __name__ == "__main__":
    sys.exit(main())
