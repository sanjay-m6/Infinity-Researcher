% ICLR 2025 author-year natbib-compatible BibTeX style
ENTRY
  { author booktitle journal pages title volume year }
  {}
  { label extra.label sort.label }

INTEGERS { nameptr namesleft numnames }

FUNCTION {output.nonnull}
{ 's :=
  output.state mid.sentence =
    { ", " * write$ }
    { output.state after.block =
        { add.period$ write$ newline$ "\newblock " write$ }
        { write$ }
      if$
      mid.sentence 'output.state :=
    }
  if$
  s
}

FUNCTION {output.check}
{ 't :=
  duplicate$ empty$
    { pop$ "empty " t * " in " * cite$ * warning$ }
    { output.nonnull }
  if$
}

FUNCTION {fin.entry}
{ add.period$
  write$
  newline$
}

FUNCTION {calc.label}
{ author empty$
    { "Anon" }
    { author }
  if$
  "(" *
  year empty$
    { "0000" }
    { year }
  if$
  * ")" *
  'label :=
}

FUNCTION {output.bibitem}
{ newline$
  "\bibitem[" write$
  label write$
  "]{" write$
  cite$ write$
  "}" write$
  newline$
  ""
  before.all 'output.state :=
}

FUNCTION {article}
{ calc.label
  output.bibitem
  author "author" output.check
  title "title" output.check
  journal "journal" output.check
  year "year" output.check
  fin.entry
}

FUNCTION {inproceedings}
{ calc.label
  output.bibitem
  author "author" output.check
  title "title" output.check
  booktitle "booktitle" output.check
  year "year" output.check
  fin.entry
}

FUNCTION {misc}
{ calc.label
  output.bibitem
  author output.nonnull
  title output.nonnull
  year output.nonnull
  fin.entry
}

FUNCTION {default.type} { misc }

READ

FUNCTION {begin.bib}
{ "\begin{thebibliography}{99}" write$ newline$ }

EXECUTE {begin.bib}
EXECUTE {init.state.consts}
ITERATE {call.type$}

FUNCTION {end.bib}
{ newline$ "\end{thebibliography}" write$ newline$ }

EXECUTE {end.bib}
