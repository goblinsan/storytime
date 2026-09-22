import { Fragment } from 'react';
import { spansOf } from '../inlineMarks';

/** Prose with its **bold** and *italic* read as marks. */
export default function Marked({ text }: { text: string }) {
  return (
    <>
      {spansOf(text).map((s, i) => (
        s.bold ? <strong key={i}>{s.text}</strong>
          : s.italic ? <em key={i}>{s.text}</em>
            : <Fragment key={i}>{s.text}</Fragment>
      ))}
    </>
  );
}
