% IEEE/CVPR fullname BibTeX style for PaperOrchestra templates
ENTRY
  { author booktitle journal pages title volume year }
  {}
  { label }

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

FUNCTION {format.authors}
{ author empty$
    { "" }
    { author }
  if$
}

FUNCTION {format.title}
{ title empty$
    { "" }
    { title "t" change.case$ }
  if$
}

FUNCTION {article}
{ output.bibitem
  format.authors "author" output.check
  format.title "title" output.check
  journal "journal" output.check
  year "year" output.check
  fin.entry
}

FUNCTION {inproceedings}
{ output.bibitem
  format.authors "author" output.check
  format.title "title" output.check
  booktitle "booktitle" output.check
  year "year" output.check
  fin.entry
}

FUNCTION {misc}
{ output.bibitem
  format.authors output.nonnull
  format.title output.nonnull
  year output.nonnull
  fin.entry
}

FUNCTION {default.type} { misc }

FUNCTION {output.bibitem}
{ newline$
  "\bibitem{" write$
  cite$ write$
  "}" write$
  newline$
  ""
  before.all 'output.state :=
}

READ

STRINGS { longest.label }

INTEGERS { number.label longest.label.width }

FUNCTION {initialize.longest.label}
{ "" 'longest.label :=
  #1 'number.label :=
  #0 'longest.label.width :=
}

FUNCTION {longest.label.pass}
{ number.label int.to.str$ 'label :=
  number.label #1 + 'number.label :=
  label width$ longest.label.width >
    { label 'longest.label :=
      label width$ 'longest.label.width :=
    }
    'skip$
  if$
}

EXECUTE {initialize.longest.label}
ITERATE {longest.label.pass}

FUNCTION {begin.bib}
{ "\begin{thebibliography}{" longest.label * "}" * write$ newline$ }

EXECUTE {begin.bib}
EXECUTE {init.state.consts}
ITERATE {call.type$}

FUNCTION {end.bib}
{ newline$ "\end{thebibliography}" write$ newline$ }

EXECUTE {end.bib}
