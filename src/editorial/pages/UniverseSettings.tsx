import { useState } from 'react';
import { useOutletContext, useParams } from 'react-router-dom';
import { editorialApi } from '../api';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import Surface from '../components/Surface';
import ThemeButton from '../looks/ThemeButton';
import type { Appearance } from '../themes';
import SurfaceMasthead from '../components/SurfaceMasthead';
import { TEXT_SIZES, applyTextSize, readTextSize, type TextSize } from '../textSize';


export default function UniverseSettings() {
  const { id = '' } = useParams();
  // The head carries the universe, like every other surface in this nav,
  // so the page has to know which universe it is on.
  const universe = useAsync((sig) => editorialApi.getUniverse(id, sig), [id]);
  const loaded = useAsync((signal) => editorialApi.getDirection(id, signal), [id]);

  const { appearance, setAppearance } = useOutletContext<{ appearance: Appearance; setAppearance: (mode: Appearance) => void }>();
  const [textSize, setTextSize] = useState<TextSize>(readTextSize);


  if (loaded.status === 'loading') {
    return <Surface name="universe-settings"><LoadingState label="Reading settings…" /></Surface>;
  }
  if (loaded.status === 'error') {
    return (
      <Surface name="universe-settings">
        <ErrorState title="Could not load settings" error={loaded.error} onRetry={loaded.retry} />
      </Surface>
    );
  }

  return (
    <Surface name="universe-settings">
      <SurfaceMasthead title={universe.data?.title ?? 'Settings'} />
      <section className="editorial-band editorial-settings-panel">
        <ThemeButton id={id} mode={appearance} setMode={setAppearance} label="Edit theme" />
      </section>

      <section className="editorial-band editorial-settings-panel">
        <div className="editorial-section-header">
          <h2 className="editorial-section-title">Text size</h2>
        </div>
        <p className="editorial-briefing__summary">
          How large the words are everywhere, headings and labels with them. It
          is kept in this browser and holds in every universe.
        </p>
        <div className="editorial-cast-tiers__group" role="group" aria-label="Text size">
          {TEXT_SIZES.map((size) => (
            <button
              key={size.id}
              type="button"
              className="editorial-button editorial-button--toggle"
              aria-pressed={textSize === size.id}
              onClick={() => { setTextSize(size.id); applyTextSize(size.id); }}
            >
              {size.label}
            </button>
          ))}
        </div>
        <p className="editorial-activity-row__time">
          {`Running text at ${TEXT_SIZES.find((s) => s.id === textSize)?.px ?? 17}px.`}
        </p>
      </section>

      <section className="editorial-band editorial-settings-panel">
        <div className="editorial-section-header">
          <h2 className="editorial-section-title">Autonomy and guardrails</h2>
        </div>
        <p className="editorial-briefing__summary">
          Autonomy posture and the prohibitions agents are held to live on the
          Direction surface, next to the standing direction they qualify.
        </p>
        <p className="editorial-activity-row__time">
          Currently <strong>{loaded.data.autonomyMode.replace('_', ' ')}</strong>
          {loaded.data.guardrails.length > 0
            ? ` with ${loaded.data.guardrails.length} guardrail${loaded.data.guardrails.length === 1 ? '' : 's'}.`
            : ', with no guardrails set.'}
        </p>
      </section>
    </Surface>
  );
}
