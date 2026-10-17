import { Fragment, useMemo } from 'react';
import { diffProse } from '../textDiff';

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * A run of unchanged words in a changed paragraph, cut to `context` words on
 * each side where it meets a change, so the change is what is read.
 */
function cut(text: string, context: number, afterChange: boolean, beforeChange: boolean): string {
  const words = text.match(/\S+\s*/g) ?? [];
  const lead = text.match(/^\s*/)?.[0] ?? '';
  if (!context) return text;
  if (afterChange && beforeChange) {
    return words.length > 2 * context + 1 ? `${lead}${words.slice(0, context).join('')}… ${words.slice(-context).join('')}` : text;
  }
  if (afterChange) return words.length > context + 1 ? `${lead}${words.slice(0, context).join('').trimEnd()} …` : text;
  if (beforeChange) return words.length > context + 1 ? `… ${words.slice(-context).join('')}` : text;
  return text;
}

interface Props {
  before: string;
  after: string;
  /** "many": the count of paragraphs changed only when there is more than one. */
  summary?: 'always' | 'many';
  /** Unchanged words kept on each side of a change within a paragraph; 0 keeps them all. */
  context?: number;
}

/**
 * A revision, shown as what it changed: changed paragraphs with the removed
 * words struck and the new ones marked (and said, for a screen reader), whole
 * paragraphs added or gone, and the untouched ones counted rather than repeated.
 */
export default function ProseDiff({ before, after, summary: show = 'always', context = 0 }: Props) {
  const diff = useMemo(() => diffProse(before, after), [before, after]);
  const summary = [
    diff.changed ? `${plural(diff.changed, 'paragraph')} changed` : null,
    diff.added ? `${plural(diff.added, 'paragraph')} added` : null,
    diff.removed ? `${plural(diff.removed, 'paragraph')} removed` : null,
  ].filter(Boolean).join(', ');

  return (
    <div className="editorial-prosediff">
      {(show === 'always' || diff.total > 1) && (
        <p className="editorial-prosediff__summary">
          {summary ? `${summary}, of ${diff.total}.` : 'Nothing changed.'}
        </p>
      )}
      {diff.blocks.map((block, i) => {
        // A diff only grows forward, so a block's place is its identity.
        const key = `${block.kind}-${i}`;
        if (block.kind === 'same') {
          return <p key={key} className="editorial-prosediff__same">{`${plural(block.count, 'paragraph')} unchanged`}</p>;
        }
        if (block.kind === 'added') {
          return <p key={key} className="editorial-prosediff__para"><ins className="editorial-prosediff__ins"><span className="editorial-prosediff__spoken">added: </span>{block.text}</ins></p>;
        }
        if (block.kind === 'removed') {
          return <p key={key} className="editorial-prosediff__para"><del className="editorial-prosediff__del"><span className="editorial-prosediff__spoken">removed: </span>{block.text}</del></p>;
        }
        return (
          <p key={key} className="editorial-prosediff__para">
            {block.words.map((w, j) => (w.kind === 'same' ? cut(w.text, context, j > 0, j < block.words.length - 1)
              : w.kind === 'added'
                ? <ins key={`w${j}`} className="editorial-prosediff__ins"><span className="editorial-prosediff__spoken">added: </span>{w.text}</ins>
                : (
                  <Fragment key={`w${j}`}>
                    <del className="editorial-prosediff__del"><span className="editorial-prosediff__spoken">removed: </span>{w.text}</del>
                    {/* A struck phrase that ends without a space would run
                        straight into the words that replace it. */}
                    {block.words[j + 1]?.kind === 'added' && !/\s$/.test(w.text) ? ' ' : null}
                  </Fragment>
                )))}
          </p>
        );
      })}
    </div>
  );
}
