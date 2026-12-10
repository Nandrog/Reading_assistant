r"""Turn LaTeX (the way Marker writes equations) into words a voice can say.

    x^2 + 3x                 -> "x squared plus 3 x"
    \int_0^1 f(x) dx         -> "the integral from 0 to 1 of f of x d x"
"""
import re

GREEK = ("alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau "
         "upsilon phi chi psi omega").split()

WORDS = {
    "times": "times", "cdot": "times", "ast": "times", "div": "divided by", "pm": "plus or minus",
    "mp": "minus or plus", "leq": "is less than or equal to", "le": "is less than or equal to",
    "geq": "is greater than or equal to", "ge": "is greater than or equal to", "neq": "is not equal to",
    "ne": "is not equal to", "approx": "is approximately", "equiv": "is equivalent to", "sim": "is similar to",
    "to": "goes to", "rightarrow": "goes to", "Rightarrow": "implies", "implies": "implies",
    "leftarrow": "gets", "leftrightarrow": "if and only if", "Leftrightarrow": "if and only if",
    "iff": "if and only if", "infty": "infinity", "partial": "partial", "nabla": "nabla",
    "in": "in", "notin": "not in", "subset": "is a subset of", "subseteq": "is a subset of or equal to",
    "cup": "union", "cap": "intersection", "emptyset": "the empty set", "forall": "for all",
    "exists": "there exists", "neg": "not", "lnot": "not", "land": "and", "wedge": "and", "lor": "or",
    "vee": "or", "oplus": "exclusive or", "ldots": "and so on", "cdots": "and so on", "dots": "and so on",
    "vdots": "and so on", "sin": "sine", "cos": "cosine", "tan": "tangent", "log": "log",
    "ln": "natural log", "exp": "exponential", "max": "the maximum of", "min": "the minimum of",
    "mod": "mod", "bmod": "mod", "lfloor": "the floor of", "rfloor": "", "lceil": "the ceiling of",
    "rceil": "", "langle": "", "rangle": "", "mid": "given", "circ": "composed with", "prime": "prime",
    "ll": "is much less than", "gg": "is much greater than", "propto": "is proportional to",
    **{g: g for g in GREEK}, **{g.capitalize(): "capital " + g for g in GREEK},
    "varepsilon": "epsilon", "varphi": "phi", "vartheta": "theta",
}
SYMBOLS = {"+": "plus", "-": "minus", "=": "equals", "<": "is less than", ">": "is greater than",
           "*": "times", "/": "over", "!": "factorial", "|": "bar", "'": "prime", "%": "percent"}
ACCENTS = {"hat": "hat", "bar": "bar", "overline": "bar", "vec": "vector", "tilde": "tilde", "dot": "dot"}
BIG = {"int": "the integral", "sum": "the sum", "prod": "the product", "oint": "the contour integral",
       "bigcup": "the union", "bigcap": "the intersection"}
PASS_THROUGH = {"text", "mathrm", "mathbf", "mathit", "mathsf", "mathtt", "operatorname", "boldsymbol",
                "mathbb", "mathcal", "textbf", "textit", "texttt", "boxed", "underline"}
IGNORED = {"left", "right", "big", "Big", "bigg", "Bigg", "quad", "qquad", "displaystyle", "limits",
           "nolimits", "textstyle", ",", ";", ":", "!", " "}

TOKEN = re.compile(r"\\[A-Za-z]+|\\.|[A-Za-z]|\d+(?:\.\d+)?|\S|\s+")


class _Reader:
    def __init__(self, latex):
        self.tokens = TOKEN.findall(latex)
        self.i = 0

    def peek(self):
        while self.i < len(self.tokens) and self.tokens[self.i].isspace():
            self.i += 1
        return self.tokens[self.i] if self.i < len(self.tokens) else None

    def next(self):
        token = self.peek()
        self.i += 1
        return token

    def argument(self):
        """The next {group}, or the next single token, spoken."""
        token = self.peek()
        if token is None:
            return ""
        if token == "{":
            self.next()
            return self.sequence("}")
        self.next()
        return self.item(token)

    def raw_group(self):
        if self.peek() != "{":
            return self.next() or ""
        self.next()
        depth, out = 1, []
        while self.i < len(self.tokens):
            token = self.tokens[self.i]
            self.i += 1
            depth += token == "{"
            depth -= token == "}"
            if depth == 0:
                break
            out.append(token)
        return "".join(out)

    def sequence(self, closer=None):
        words = []
        while True:
            token = self.next()
            if token is None or token == closer:
                break
            if token in ("^", "_"):
                words.append(self.script(token))
                continue
            if token == "(" and words and re.fullmatch(r"[a-zA-Z]( prime)?", words[-1]) and words[-1] != "a":
                words.append("of " + self.sequence(")"))
                continue
            words.append(self.item(token))
        return " ".join(w for w in words if w)

    def script(self, kind):
        value = self.argument()
        if kind == "_":
            return f"sub {value}"
        if value == "2":
            return "squared"
        if value == "3":
            return "cubed"
        if value in ("prime", "composed with"):
            return "prime" if value == "prime" else "degrees"
        return f"to the power of {value}"

    def limits(self):
        low = high = ""
        while self.peek() in ("_", "^", "\\limits"):
            token = self.next()
            if token == "_":
                low = self.argument()
            elif token == "^":
                high = self.argument()
        return low, high

    def item(self, token):
        if token == "{":
            return self.sequence("}")
        if token == "}":
            return ""
        if not token.startswith("\\"):
            return SYMBOLS.get(token, "" if token in "()[]&$" else token)
        name = token[1:]
        if name in ("frac", "dfrac", "tfrac"):
            top, bottom = self.argument(), self.argument()
            if len(top.split()) == 1 and len(bottom.split()) == 1:
                return f"{top} over {bottom}"
            return f"the fraction with numerator {top} and denominator {bottom},"
        if name == "binom":
            top, bottom = self.argument(), self.argument()
            return f"{top} choose {bottom}"
        if name == "sqrt":
            root = ""
            if self.peek() == "[":
                self.next()
                root = self.sequence("]")
            inside = self.argument()
            if root in ("", "2"):
                return f"the square root of {inside}"
            return f"the {'cube' if root == '3' else root + '-th'} root of {inside}"
        if name in BIG:
            low, high = self.limits()
            phrase = BIG[name]
            if low and high:
                phrase += f" from {low} to {high}"
            elif low:
                phrase += f" over {low}"
            return phrase + " of"
        if name == "lim":
            low, _ = self.limits()
            return f"the limit as {low} of" if low else "the limit of"
        if name in ACCENTS:
            return f"{self.argument()} {ACCENTS[name]}"
        if name in PASS_THROUGH:
            if name.startswith("text") or name in ("mathrm", "operatorname"):
                return self.raw_group().replace("\\", "").strip()
            return self.argument()
        if name == "pmod":
            return f"modulo {self.argument()}"
        if name == "begin":
            environment = self.raw_group()
            if environment == "array":
                self.raw_group()
            return "the matrix" if "matrix" in environment else ("the cases" if environment == "cases" else "")
        if name == "end":
            self.raw_group()
            return ""
        if name == "\\":
            return ", next line,"
        if name in IGNORED:
            return ""
        if name in WORDS:
            return WORDS[name]
        return name if name.isalpha() else name


def latex_to_speech(latex):
    latex = latex.strip().strip("$").strip()
    latex = re.sub(r"\\(tag|label)\s*\{[^}]*\}", "", latex)
    spoken = _Reader(latex).sequence()
    spoken = re.sub(r"\s+([,.;:])", r"\1", spoken)
    return re.sub(r"\s+", " ", spoken).strip(" ,")


UNICODE = {"×": " times ", "÷": " divided by ", "±": " plus or minus ", "≤": " is at most ",
           "≥": " is at least ", "≠": " is not equal to ", "≈": " is approximately ", "→": " goes to ",
           "←": " gets ", "⇒": " implies ", "⇔": " if and only if ", "∞": " infinity ", "√": " the square root of ",
           "∑": " the sum of ", "∫": " the integral of ", "·": " times ", "−": " minus ", "∈": " in ",
           "∀": " for all ", "∃": " there exists ", "∧": " and ", "∨": " or ", "¬": " not ", "⊕": " exclusive or ",
           "²": " squared ", "³": " cubed ", "♦": "", "•": "", "…": " and so on ", "=": " equals ",
           "^": " to the power of "}


def symbols_to_speech(text):
    """For ordinary text that contains mathematical symbols."""
    for symbol, words in UNICODE.items():
        if symbol in text:
            text = text.replace(symbol, words)
    return re.sub(r"[ \t]+", " ", text).strip()
