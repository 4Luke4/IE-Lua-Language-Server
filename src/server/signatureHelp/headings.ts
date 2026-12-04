// The parameters of a library function, read from its documented heading
// (`string.format (formatstring, ···)`, `table.insert (list, [pos,] value)`,
// `buf = buf:put([str|num|obj] [,…])`). Pure: no LSP or `vscode` imports.
//
// The libraries are described by their documentation, which has headings and no
// structured parameters. A heading is read only when it is one line of the form
// `[results =] name(parameters)`, and every part of the parameter text is a
// name, an alternative of names (`str|num|obj`), a name followed by `...`, or
// a lone `...`, `···` or `…`, separated by `,` and square brackets (which only
// mark optional parameters). A heading with several forms, or anything else,
// has no parameters: reading it would be guessing.

export interface HeadingParameter {
  /** The parameter in the heading: `[start, end)` offsets into the heading. */
  readonly start: number;
  readonly end: number;
  /** It stands for any number of arguments (`···`, `...`, `x2...`). */
  readonly vararg: boolean;
}

const NAME = String.raw`[A-Za-z_]\w*`;
/** What precedes the `(`: results and `=` (`ptr, len = `), then the function (`buf:put`, `string.format`). */
const PREFIX = new RegExp(String.raw`^(?:${NAME}(?:\s*,\s*${NAME})*\s*=\s*)?${NAME}(?:[.:]${NAME})*\s*$`);
const PARAMETER = new RegExp(String.raw`^(?:${NAME}(?:\|${NAME})*(?:\.\.\.|…)?|\.\.\.|···|…)$`);

/** The parameters of the single-form heading, or `undefined` when it has none to read (several forms, or anything unexpected). */
export function headingParameters(heading: string): readonly HeadingParameter[] | undefined {
  if (heading.includes('\n') || !heading.endsWith(')')) return undefined;
  const open = heading.indexOf('(');
  if (open < 0 || !PREFIX.test(heading.slice(0, open))) return undefined;
  const parameters: HeadingParameter[] = [];
  const closeStart = heading.length - 1;
  let position = open + 1;
  for (const piece of heading.slice(open + 1, closeStart).split(/([,[\]])/)) {
    const text = piece.trim();
    if (text !== '' && !/^[,[\]]$/.test(piece)) {
      if (!PARAMETER.test(text)) return undefined;
      const start = position + piece.indexOf(text);
      parameters.push({ start, end: start + text.length, vararg: /(?:\.\.\.|…|···)$/.test(text) });
    }
    position += piece.length;
  }
  return parameters;
}
