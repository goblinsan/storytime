import { Link } from 'react-router-dom';
import { editorialApi, type MediaAsset } from '../api';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import BookView from './BookView';
import { boardPath } from '../paths';
import type { ReadingOrder } from '../workTree';

/**
 * A picture book read as a book: its pages facing each other, two at a
 * time, turned with the arrows or the keyboard. The pages of every part
 * of the story are gathered in reading order and opened at the part the
 * reader came in on. The words are on the pages, so nothing else is shown.
 */
export default function BookReader({ universeId, workId, order, drawnFor }: {
  universeId: string; workId: string; order: ReadingOrder;
  drawnFor: (panelId: string) => MediaAsset[];
}) {
  const partIds = order.pages.map((p) => p.id).join(',');
  const gathered = useAsync(async (signal) => {
    const parts = await Promise.all(order.pages.map(async (part) => ({
      id: part.id, title: part.title, pages: (await editorialApi.listWorkPages(part.id, signal)).pages,
    })));
    // The cover is the story's own page; a work that stands alone keeps its cover among its pages.
    const own = order.story.id === workId || order.pages.some((p) => p.id === order.story.id)
      ? [] : (await editorialApi.listWorkPages(order.story.id, signal)).pages;
    return { parts, own };
  }, [partIds, order.story.id]);

  if (gathered.status === 'error') return <ErrorState title="Could not gather the pages" error={gathered.error} onRetry={gathered.retry} />;
  if (!gathered.data) return <LoadingState label="Gathering the pages…" />;
  return (
    <BookView
      parts={gathered.data.parts}
      own={gathered.data.own}
      drawnFor={drawnFor}
      openAt={workId}
      empty="No pages yet. Make them in the studio."
      aboutPart={(part) => <Link className="editorial-link" to={boardPath(universeId, part.id)}>studio</Link>}
    />
  );
}
