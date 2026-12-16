"""Input processing: lines -> fields -> case control and bulk cards.

Python counterpart of CoFE's BdfLines / BdfFields / CaseControl input processors.
Formats: free field (commas), small field (8 columns), large field (16 columns, name ending
with '*'), continuations (blank, '+' or '*' first field), INCLUDE through a resolver.
"""
import re


class BdfError(Exception):
    """Error in the input deck (message shown to the user)."""


class Messages:
    """Info / warning / error messages collected along the run."""

    def __init__(self):
        self.items = []

    def info(self, text):
        self.items.append({"level": "info", "text": text})

    def warn(self, text):
        self.items.append({"level": "warning", "text": text})

    def error(self, text):
        self.items.append({"level": "error", "text": text})

    @property
    def has_error(self):
        return any(m["level"] == "error" for m in self.items)


# --------------------------------------------------------------------------- casting
_SHORT_EXP = re.compile(r"^([+-]?(\d+\.?\d*|\.\d+))([+-]\d+)$")


def to_real(s, default=None, what="field"):
    s = (s or "").strip()
    if s == "":
        return default
    t = s.upper().replace("D", "E")
    try:
        return float(t)
    except ValueError:
        m = _SHORT_EXP.match(t)          # Nastran short exponent: 2.7-9, 7.+4
        if m:
            return float(m.group(1) + "E" + m.group(3))
    raise BdfError(f"{what}: cannot read a real number from '{s}'")


def to_int(s, default=None, what="field"):
    s = (s or "").strip()
    if s == "":
        return default
    try:
        return int(s)
    except ValueError:
        try:
            f = float(s)
            if f.is_integer():
                return int(f)
        except ValueError:
            pass
    raise BdfError(f"{what}: cannot read an integer from '{s}'")


def is_int(s):
    return re.fullmatch(r"\s*[+-]?\d+\s*", s or "") is not None


def components(s, what="components"):
    """'123456' -> [1, 2, 3, 4, 5, 6]; '0' or blank -> []."""
    s = (s or "").strip()
    if s in ("", "0"):
        return []
    out = []
    for ch in s:
        if not ch.isdigit() or not 1 <= int(ch) <= 6:
            raise BdfError(f"{what}: invalid component '{s}'")
        if int(ch) not in out:
            out.append(int(ch))
    return sorted(out)


# --------------------------------------------------------------------------- lines
class Card:
    __slots__ = ("name", "fields", "width", "text")

    def __init__(self, name, fields, width, text):
        self.name, self.fields, self.width, self.text = name, fields, width, text

    def f(self, i):
        """Field i (1-based, as in the Nastran QRG: field 1 is the first after the name)."""
        return self.fields[i - 1] if 0 < i <= len(self.fields) else ""

    def __repr__(self):
        return f"Card({self.name}, {self.fields})"


def _split_line(line):
    """Return (name, data_fields, width, is_continuation) for one bulk line."""
    line = line.expandtabs(8).rstrip("\n\r")
    if "," in line:
        parts = [p.strip() for p in line.split(",")]
        head, data = parts[0], parts[1:]
        if len(data) == 9 and (data[8] == "" or data[8].startswith("+")):
            data = data[:8]                     # field 10 = continuation marker
        cont = head == "" or head.startswith("+") or head.startswith("*")
        large = head.endswith("*") and not cont
        if large:                               # free-field large format: 4 data fields per line
            data = data[:4]
        name = "" if cont else head.upper().rstrip("*")
        return name, data, (4 if large or head.startswith("*") else 8), cont
    head = line[:8]
    cont = head.strip() == "" or head.startswith("+") or head.startswith("*")
    large = head.startswith("*") or ("*" in head and not cont)
    if large:
        data = [line[8 + 16 * k: 24 + 16 * k].strip() for k in range(4)]
        width = 4
    else:
        data = [line[8 + 8 * k: 16 + 8 * k].strip() for k in range(8)]
        width = 8
    name = "" if cont else head.strip().upper().rstrip("*")
    return name, data, width, cont


def read_deck(text, msgs, resolver=None, _depth=0):
    """Split a deck into executive, case control and bulk lines (comments removed).

    resolver(name) -> text of an INCLUDE file, or None.
    """
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    has_bulk = any(l.split("$", 1)[0].strip().upper().replace(",", " ").startswith("BEGIN BULK")
                   or l.split("$", 1)[0].strip().upper().startswith("BEGIN SUPER") for l in lines)
    has_cend = any(l.split("$", 1)[0].strip().upper().startswith("CEND") for l in lines)
    execl, case, bulk = [], [], []
    section = "bulk" if not has_bulk else ("exec" if has_cend else "case")

    def include(line):
        m = re.search(r"INCLUDE\s+['\"]?([^'\"]+)['\"]?", line, re.I)
        name = m.group(1).strip() if m else ""
        if resolver is None or _depth > 5:
            msgs.warn(f"INCLUDE '{name}' ignored (no file access here): paste the file into the deck.")
            return None
        sub = resolver(name)
        if sub is None:
            msgs.error(f"INCLUDE file '{name}' not found.")
            return None
        return read_deck(sub, msgs, resolver, _depth + 1)

    for raw in lines:
        line = raw.split("$", 1)[0].rstrip()
        up = line.strip().upper()
        if not up:
            continue
        if up.startswith("INCLUDE"):
            sub = include(line)
            if sub is not None:
                e_, c_, b_ = sub
                {"exec": execl, "case": case, "bulk": bulk}[section].extend(
                    e_ + c_ + b_ if section != "bulk" else b_ + c_ + e_)
            continue
        if section == "exec":
            if up.startswith("CEND"):
                section = "case"
            else:
                execl.append(line.strip())
        elif section == "case":
            if up.replace(",", " ").startswith("BEGIN BULK") or up.startswith("BEGIN SUPER"):
                section = "bulk"
            else:
                case.append(line.strip())
        else:
            if up.startswith("ENDDATA"):
                break
            bulk.append(line)
    if not has_bulk and _depth == 0:
        msgs.info("No BEGIN BULK found: the whole text is read as Bulk Data.")
    return execl, case, bulk


def bulk_cards(bulk_lines):
    cards = []
    for line in bulk_lines:
        name, data, width, cont = _split_line(line)
        if cont:
            if not cards:
                continue
            card = cards[-1]
            while len(card.fields) % card.width:
                card.fields.append("")
            card.fields.extend(data)
            card.width = width
        else:
            cards.append(Card(name, list(data), width, line.strip()))
    for c in cards:                      # drop trailing blanks
        while c.fields and c.fields[-1] == "":
            c.fields.pop()
    return cards


# --------------------------------------------------------------------------- executive + case control
ANALYSIS_OF_SOL = {101: "STATICS", 103: "MODES", 105: "BUCK"}


def read_sol(exec_lines):
    for l in exec_lines:
        m = re.match(r"\s*SOL\s+(\w+)", l, re.I)
        if m:
            s = m.group(1).upper()
            names = {"SESTATIC": 101, "SEMODES": 103, "SEBUCKL": 105}
            return names.get(s, to_int(s, 101) if is_int(s) else 101)
    return None


class Subcase:
    KEYS = ("SPC", "LOAD", "METHOD", "STATSUB", "ANALYSIS", "LABEL", "SUBTITLE", "TITLE")

    def __init__(self, sid):
        self.id = sid
        self.values = {}

    def get(self, k, default=None):
        return self.values.get(k, default)


def read_case_control(case_lines, sol, msgs):
    glob = Subcase(0)
    subs = []
    cur = glob
    for l in case_lines:
        up = l.upper().strip()
        if up.startswith("SUBCASE"):
            parts = up.split()
            cur = Subcase(to_int(parts[1] if len(parts) > 1 else str(len(subs) + 1), len(subs) + 1))
            subs.append(cur)
            continue
        if "=" not in l:
            continue
        k, v = [t.strip() for t in l.split("=", 1)]
        k = k.upper().split("(")[0].strip()
        if k in ("SPC", "LOAD", "METHOD", "STATSUB"):
            vv = v.split()[0] if v.split() else ""
            if is_int(vv):
                cur.values[k] = int(vv)
        elif k == "ANALYSIS":
            cur.values[k] = v.upper().split()[0]
        elif k in ("LABEL", "SUBTITLE", "TITLE"):
            cur.values[k] = v
    if not subs:
        subs = [Subcase(1)]
    own = {id(sc): set(sc.values) for sc in subs}
    for sc in subs:
        for k in Subcase.KEYS:
            if k not in sc.values and k in glob.values:
                sc.values[k] = glob.values[k]
        if "ANALYSIS" not in sc.values:
            default = ANALYSIS_OF_SOL.get(sol or 101, "STATICS")
            if default == "BUCK":         # SOL 105: the subcase with its own METHOD (or STATSUB) buckles, the others are static
                default = "BUCK" if own[id(sc)] & {"METHOD", "STATSUB"} else "STATICS"
            sc.values["ANALYSIS"] = default
        a = sc.values["ANALYSIS"]
        if a in ("STATIC", "STATICS", "SESTATIC"):
            sc.values["ANALYSIS"] = "STATICS"
        elif a.startswith("MODE") or a == "SEMODES":
            sc.values["ANALYSIS"] = "MODES"
        elif a.startswith("BUCK"):
            sc.values["ANALYSIS"] = "BUCK"
        else:
            msgs.warn(f"Subcase {sc.id}: ANALYSIS = {a} not supported, run as STATICS.")
            sc.values["ANALYSIS"] = "STATICS"
    if (sol == 105 and len(subs) >= 2 and not any(s.get("ANALYSIS") == "BUCK" for s in subs)
            and subs[-1].get("METHOD") is not None and "ANALYSIS" not in own[id(subs[-1])] and "LOAD" not in own[id(subs[-1])]):
        subs[-1].values["ANALYSIS"] = "BUCK"     # METHOD given above the subcases: the last one is the buckling subcase
    if sol == 105 and not any(s.get("ANALYSIS") == "BUCK" for s in subs) and len(subs) == 1:
        msgs.warn("SOL 105 with a single subcase: Nastran needs a static subcase and a buckling subcase.")
    return glob, subs
