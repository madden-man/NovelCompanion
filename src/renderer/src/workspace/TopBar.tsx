import { useId } from 'react';
import { useStoryTime } from './storyTime';
import { useStrandOptions } from './timeline/StoryTimeDialog';
import { Ribbon } from './ribbon';
import { YearDial } from './YearDial';
import { MusicButton } from './music/MusicButton';

/** The phone's dial (PH-29) reads the year range from here. */

/**
 * The bar above every screen of an open bible (A59 DS-6, DS-7, DS-8): the
 * year dial with the era as a button that opens the year (KB-2, as Cmd+T
 * does), the chapter being written, and the Desk. The dial and Writing read
 * and write the one story time (TM-3), so the tree, the timeline, character
 * ages, and the desk follow them. While a chapter is picked its ribbon hangs
 * from the bar's lower edge.
 */
export function TopBar(props: {
  onRelevant: () => void;
  /** SM-10: the Desk is the screen showing. */
  relevantActive?: boolean;
}) {
  const story = useStoryTime();
  const strands = useStrandOptions();
  const time = story.time ?? { year: story.year };
  const ids = { writing: useId() };

  const writing = strands.find(
    (s) => s.chapterId === time.chapterId && s.strandId === time.strandId,
  );

  const pickChapter = (key: string) => {
    const s = strands.find((o) => o.key === key);
    if (!s) story.set({ year: time.year });
    else story.set({ year: s.year ?? time.year, chapterId: s.chapterId, strandId: s.strandId });
  };

  return (
    <section className="ws-topbar" aria-label="Story time and session" data-testid="top-bar">
      <YearDial />
      <div className="topbar-writing">
        <label htmlFor={ids.writing}>Writing</label>
        <select
          id={ids.writing}
          value={writing?.key ?? ''}
          onChange={(e) => pickChapter(e.target.value)}
          data-testid="top-writing"
        >
          <option value="">No chapter picked</option>
          {strands.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      <div className="topbar-session">
        <button
          type="button"
          className="btn small"
          onClick={props.onRelevant}
          aria-current={props.relevantActive ? 'page' : undefined}
          data-testid="top-relevant"
        >
          Desk
        </button>
        <MusicButton />
      </div>
      <Ribbon />
    </section>
  );
}
