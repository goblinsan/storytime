import { orbit, treatment } from '../looks/choices';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { editorialApi, type MediaAsset, type WorkPage } from '../api';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import Surface from '../components/Surface';
import PageCanvas from '../components/PageCanvas';
import BookView from '../components/BookView';
import Marked from '../components/Marked';
import { designFor, pageRatio } from '../pageDesign';
import { toParagraphs } from '../readerText';

type View = 'pages' | 'words';

/**
 * A published work, for anyone: no sign-in, nothing from the studio. It reads
 * the frozen copy the author published (server/editions.js) and draws it with
 * the editor's own parts: a picture book opens as a book, its pages turned two
 * at a time; any work can be read as its words, with its plates in place.
 */
export default function PublicReader() {
  const { slug = '' } = useParams();
  const edition = useAsync((signal) => editorialApi.getEdition(slug, signal), [slug]);
  const isBook = edition.data?.type === 'childrens_book';
  const [view, setView] = useState<View | null>(null);
  const showing: View = view ?? (isBook ? 'pages' : 'words');

  useEffect(() => {
    if (edition.data) document.title = `${edition.data.title} · Contesora`;
  }, [edition.data]);

  const drawnFor = useMemo(() => {
    const pictures = edition.data?.pictures ?? {};
    return (panelId: string): MediaAsset[] => {
      const art = pictures[panelId];
      return art ? [{ id: panelId, url: art.url, width: art.width, height: art.height, subject: { type: 'panel', id: panelId } } as unknown as MediaAsset] : [];
    };
  }, [edition.data]);

  const frame = (children: React.ReactNode) => (
    <Surface name="public-reader">
      <div className="editorial-app editorial-reader editorial-reader--theme-light" style={treatment(orbit, 'light')}>{children}</div>
    </Surface>
  );

  if (edition.status === 'loading') return frame(<LoadingState label="Opening…" />);
  if (edition.status === 'error') {
    return frame(
      <div className="editorial-reader__viewport">
        <ErrorState title="Could not open this work" error={edition.error} onRetry={edition.retry} />
        <p className="editorial-rail__note"><a className="editorial-link" href="/">Contesora</a></p>
      </div>,
    );
  }
  const work = edition.data;
  const plate = (page: WorkPage, className = 'editorial-reader__plate') => {
    const design = designFor(page.design, { plated: true, book: isBook });
    const art = page.panels[0] ? drawnFor(page.panels[0].id)[0] : null;
    return (
      <figure className={className} key={page.id} style={{ ['--plate-ratio' as string]: pageRatio(design, art) }}>
        <PageCanvas page={page} design={design} pictures={drawnFor} preview />
      </figure>
    );
  };
  // A novel's parts are chapters, and have titles worth reading; a picture
  // book's parts are its pages, and their names ("Page 1") are not.
  const inStory = work.parts.length > 1 && !isBook;
  const partPages = work.parts.map((part) => ({ id: part.id, title: part.title, pages: part.pages }));
  const coverInParts = work.cover ? work.parts.some((p) => p.pages.some((page) => page.id === work.cover?.id)) : false;

  return frame(
    <>
      <header className="editorial-viewbar">
        <div className="editorial-viewbar__place">
          <a className="editorial-button editorial-button--ghost editorial-viewbar__back" href="/">
            <span className="editorial-viewbar__word">Contesora</span>
          </a>
        </div>
        <div className="editorial-viewbar__title">
          <span className="editorial-viewbar__name">{work.title}</span>
          <span className="editorial-viewbar__meta">
            {`Published ${new Date(work.publishedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`}
          </span>
        </div>
        <div className="editorial-viewbar__right">
          {isBook && (
            <button
              type="button"
              className="editorial-button editorial-button--toggle"
              aria-pressed={showing === 'pages'}
              onClick={() => setView(showing === 'pages' ? 'words' : 'pages')}
            >
              {showing === 'pages' ? 'Read the words' : 'Turn the pages'}
            </button>
          )}
        </div>
      </header>

      <div className="editorial-reader__viewport">
        {isBook && showing === 'pages' ? (
          <BookView
            parts={partPages}
            own={work.cover && !coverInParts ? [work.cover] : []}
            drawnFor={drawnFor}
            empty="This book has no pages yet."
          />
        ) : (
          <article className="editorial-reader__prose" style={{ ['--reader-font-size' as string]: '17px' }}>
            {work.cover && plate(work.cover, 'editorial-reader__plate editorial-reader__cover')}
            <h1 className="editorial-reader__chapter-title">{work.title}</h1>
            {work.parts.map((part) => {
              const paragraphs = toParagraphs(part.content);
              const pages = part.pages.filter((p) => p.id !== work.cover?.id);
              const placed = (count: number) => pages.filter((p) => p.afterParagraph === count).map((p) => plate(p));
              const later = pages.filter((p) => p.afterParagraph == null || p.afterParagraph > paragraphs.length);
              return (
                <section className="editorial-reader__part" key={part.id} aria-label={part.title}>
                  {inStory && <h2 className="editorial-reader__chapter-title">{part.title}</h2>}
                  {placed(0)}
                  {paragraphs.map((p) => (
                    <Fragment key={p.index}>
                      <p><Marked text={p.text} /></p>
                      {placed(p.index + 1)}
                    </Fragment>
                  ))}
                  {later.map((p) => plate(p))}
                </section>
              );
            })}
          </article>
        )}
      </div>
    </>,
  );
}
