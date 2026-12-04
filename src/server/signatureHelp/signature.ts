// Signature help for a call: what is called, its parameters and the one the
// cursor is in. Pure: no LSP or `vscode` imports.
//
// The callee is found as completion finds the name (completion/candidates.ts),
// so it is what hover describes (hover/resolve.ts): a function the document
// defines (with its LuaCATS `@param` entries), a library function, or an EEex
// function (name and link only: EEex-Docs does not store parameters). Anything
// else has no signature: a variable that is not provably a function, and the
// globals the server knows nothing about (`io`, `os`, `require`).
//
// A call and the definition may differ in `self`: `o:f(x)` passes `o` as the
// first parameter of `function Obj.f(self, x)`, and `Obj.m(o, x)` passes it to
// `function Obj:m(x)`. The signature is the definition's, as hover writes it,
// and the active parameter is shifted by one in these cases (`string` methods,
// documented as `string.rep (s, n [, sep])`, are called `s:rep(n)`).

import { renderParam } from '../docComments/render.ts';
import { completionCandidates } from '../completion/candidates.ts';
import type { HoverFormat } from '../hover/render.ts';
import { renderDocumentation, renderSignature } from '../hover/render.ts';
import type { Library } from '../hover/knowledge.ts';
import type { HoverTarget } from '../hover/resolve.ts';
import type { Messages } from '../l10n.ts';
import type * as Ast from '../syntax/ast.ts';
import { callSiteAt, type CallSite } from '../syntax/callContext.ts';
import type { ParsedDocument } from '../syntax/document.ts';
import { parameterDoc } from '../docComments/attach.ts';
import { headingParameters } from './headings.ts';

export interface SignatureParameter {
  /** `[start, end)` offsets into the signature's label. */
  readonly start: number;
  readonly end: number;
  /** The `@param` entry of a function the document defines. */
  readonly documentation?: string;
}

export interface Signature {
  readonly label: string;
  readonly parameters: readonly SignatureParameter[];
  /** The documentation as hover gives it, without its code line. */
  readonly documentation?: string;
  /** The index in `parameters` of the one the cursor is in; `undefined` when it is in none. */
  readonly activeParameter: number | undefined;
}

/** How the definition and the call pass `self`: see the header. */
function selfShift(definedWithColon: boolean, calledWithColon: boolean): number {
  return Number(calledWithColon) - Number(definedWithColon);
}

/** The function expression a document-defined target is. */
function functionOf(target: HoverTarget): { readonly func: Ast.FunctionExpression; readonly definedWithColon: boolean } | undefined {
  const fromSite = (site: Extract<HoverTarget, { kind: 'local' | 'global' }>['site']): Ast.FunctionExpression | undefined => {
    switch (site?.kind) {
      case 'localFunction':
      case 'functionDeclaration':
        return site.func;
      case 'local':
      case 'assignment':
        return site.value?.kind === 'FunctionExpression' ? site.value : undefined;
      default:
        return undefined;
    }
  };
  switch (target.kind) {
    case 'local':
    case 'global': {
      const func = fromSite(target.site);
      return func && { func, definedWithColon: false };
    }
    case 'member':
      return { func: target.definition.func, definedWithColon: target.definition.method };
    default:
      return undefined;
  }
}

/** The index of the parameter the cursor is in, given the argument it is in and the shift of `self`. */
export function activeParameterIndex(argument: number, shift: number, parameters: readonly { readonly vararg: boolean }[]): number | undefined {
  const index = argument + shift;
  if (index < 0) return undefined;
  if (index < parameters.length) return index;
  // More arguments than parameters: the last one takes them if it is `...`.
  return parameters.at(-1)?.vararg ? parameters.length - 1 : undefined;
}

function documentSignature(
  document: ParsedDocument,
  target: HoverTarget,
  site: CallSite,
  format: HoverFormat,
  messages: Messages,
): Signature | undefined {
  const defined = functionOf(target);
  if (!defined) return undefined;
  const { func } = defined;
  const label = renderSignature(target, messages);
  // The code line ends with the parameter list as written: `(a, b, ...)`.
  const names = func.parameters.map((parameter) => parameter.name);
  const list = `(${[...names, ...(func.isVararg ? ['...'] : [])].join(', ')})`;
  if (!label.endsWith(list)) return undefined;
  let position = label.length - list.length + 1;
  const parameters = [...func.parameters.map((parameter) => ({ name: parameter.name, vararg: false, identifier: parameter })), ...(func.isVararg ? [{ name: '...', vararg: true, identifier: undefined }] : [])].map(
    ({ name, vararg, identifier }): SignatureParameter & { readonly vararg: boolean } => {
      const start = position;
      position += name.length + 2;
      const entry = identifier && parameterDoc(document, identifier);
      return { start, end: start + name.length, vararg, ...(entry ? { documentation: renderParam(entry, format) } : {}) };
    },
  );
  return finish(label, parameters, renderDocumentation(target, format, messages), site.argument, selfShift(defined.definedWithColon, isColonCall(site)));
}

function finish(
  label: string,
  parameters: readonly (SignatureParameter & { readonly vararg: boolean })[],
  documentation: string | undefined,
  argument: number,
  shift: number,
): Signature {
  return {
    label,
    parameters: parameters.map(({ start, end, documentation: doc }) => ({ start, end, ...(doc === undefined ? {} : { documentation: doc }) })),
    ...(documentation === undefined ? {} : { documentation }),
    activeParameter: activeParameterIndex(argument, shift, parameters),
  };
}

const isColonCall = ({ context }: CallSite): boolean => context.kind === 'stringMethod' || (context.kind === 'member' && context.operator === ':');

/** The signature of `target`, which `site` calls, or `undefined` when it is not a function the server can describe. */
export function describeSignature(document: ParsedDocument, target: HoverTarget, site: CallSite, format: HoverFormat, messages: Messages): Signature | undefined {
  switch (target.kind) {
    case 'local':
    case 'member':
      return documentSignature(document, target, site, format, messages);
    case 'global':
      // Without a function, a global is known only by its EEex-Docs link, if it has one.
      return functionOf(target) ? documentSignature(document, target, site, format, messages) : target.link ? plain(target, site, format, messages) : undefined;
    case 'external':
      return plain(target, site, format, messages);
    case 'library':
    case 'engineReplaced': {
      const { entry } = target;
      if (!entry || (entry.kind !== 'function' && entry.kind !== 'method')) return undefined;
      const parsed = headingParameters(entry.heading);
      const label = renderSignature(target, messages);
      const parameters = (parsed ?? []).map((parameter) => ({ start: parameter.start, end: parameter.end, vararg: parameter.vararg }));
      // `string.rep (s, n)` is written with its receiver but called `s:rep(n)`; `buf:put(…)` has it implicit.
      const shift = selfShift(entry.kind === 'method', isColonCall(site));
      return finish(label, parameters, renderDocumentation(target, format, messages), site.argument, parsed ? shift : 0);
    }
  }
}

/** A function known by name only (EEex-Docs): no parameters to show. */
function plain(target: HoverTarget, site: CallSite, format: HoverFormat, messages: Messages): Signature {
  return finish(renderSignature(target, messages), [], renderDocumentation(target, format, messages), site.argument, 0);
}

/** The signature help at `offset` (in the text `document` was parsed from), or `undefined` when the cursor is in no call the server can describe. */
export function signatureAt(document: ParsedDocument, offset: number, library: Library, format: HoverFormat, messages: Messages): Signature | undefined {
  const site = callSiteAt(document, document.text, offset);
  if (!site) return undefined;
  const found = completionCandidates(document, { context: site.context, chunkIndex: site.chunkIndex, expression: site.expression, start: site.nameStart, end: site.nameStart, prefix: '' }, library).find((candidate) => candidate.label === site.name);
  return found?.target && describeSignature(document, found.target, site, format, messages);
}
