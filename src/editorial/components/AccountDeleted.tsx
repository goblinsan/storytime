import Surface from './Surface';
import SurfaceMasthead from './SurfaceMasthead';

/** What the shell shows once the account is gone, whatever page is asked for. */
export default function AccountDeleted({ universes }: { universes: number }) {
  return (
    <Surface name="account-deleted">
      <SurfaceMasthead title="Account deleted" status="" />
      <section className="editorial-band editorial-settings-panel">
        <p className="editorial-briefing__summary">
          {`Your account is gone, with ${universes} ${universes === 1 ? 'universe' : 'universes'} you owned.`}
        </p>
        <p className="editorial-briefing__summary">
          Coming back to this site starts a new, empty account. To stop being able to sign in at all, ask the person
          who invited you to take your address off the invite list.
        </p>
      </section>
    </Surface>
  );
}
