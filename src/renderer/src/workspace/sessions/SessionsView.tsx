import { useMemo, useState } from 'react';
import { entryTitle } from '../../../../shared/schema';
import { questionCounts } from '../../../../shared/domain/questions';
import { plainError } from '../../api';
import { useWriteGuard } from '../../connection';
import { useEntries } from '../data';
import type { Entry } from '../data';
import { EntryEditable, saveEntryField } from '../editable';
import { useLookup } from '../pickers';
import { RowEditor } from '../rowEditor';
import type { Picked } from '../rowEditor';
import { useUndo } from '../undo';
import { NewEntryForm } from '../views';
import { Zh } from '../Zh';
import { EmptyState } from '../emptyState';
import './sessions.css';
import './questions.css';

/**
 * SM-11: the Questions screen, the open questions (OQ-1). DS-13: each
 * question is an index card. The question edits in place, Decide opens the
 * decision on the card and saving it marks the question decided, a decided
 * card wears its stamp and keeps its decision, and Open again reverses it.
 * Open and Decided filter the grid. A43: More opens the full editor on the
 * card, one at a time, and New question opens its form as the first card.
 */
export function QuestionsView() {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [newQuestion, setNewQuestion] = useState(false);
  const ro = useWriteGuard();
  // EX-8: with no question the empty state carries the one New question; the head's waits.
  const none = useEntries('openQuestions').length === 0 && !newQuestion;

  const startNew = () => {
    setPicked(null);
    setNewQuestion(true);
  };

  /** A43: a second pick of the open card closes it. */
  const pick = (id: string) => {
    setNewQuestion(false);
    setPicked((p) => (p?.id === id ? null : { collection: 'openQuestions', id }));
  };

  return (
    <div className="ws-wide-area" data-testid="questions-view">
      <div className="ws-wide stack sessions q-screen">
        <div className="q-title-row">
          <h2 id="sessions-questions">Questions</h2>
          {!none && (
            <button
              type="button"
              className="btn primary"
              onClick={startNew}
              disabled={ro.off}
              aria-expanded={newQuestion}
              {...ro.tip}
            >
              New question
            </button>
          )}
        </div>
        <Questions
          open={picked}
          onPick={pick}
          onClose={() => setPicked(null)}
          newQuestion={newQuestion}
          onNew={startNew}
          onCreated={(id) => {
            setNewQuestion(false);
            setPicked({ collection: 'openQuestions', id });
          }}
          onCancelNew={() => setNewQuestion(false)}
        />
      </div>
    </div>
  );
}

/** Newest first: by when the question was made, then by its ID. */
function newestFirst(a: Entry, b: Entry): number {
  const at = (e: Entry) => (typeof e.createdAt === 'string' ? e.createdAt : '');
  return at(b).localeCompare(at(a)) || b._id.localeCompare(a._id);
}

const isDecided = (q: Entry) => q.state === 'decided';

/** OQ-1, DS-13: the filter chips and the grid of cards. */
function Questions(props: {
  open: Picked | null;
  onPick: (id: string) => void;
  onClose: () => void;
  newQuestion: boolean;
  onNew: () => void;
  onCreated: (id: string) => void;
  onCancelNew: () => void;
}) {
  const questions = useEntries('openQuestions');
  const ro = useWriteGuard();
  const [show, setShow] = useState({ open: true, decided: true });
  const counts = useMemo(() => questionCounts(questions), [questions]);
  const cards = useMemo(
    () => questions.filter((q) => (isDecided(q) ? show.decided : show.open)).sort(newestFirst),
    [questions, show],
  );
  const aboutIds = useMemo(
    () => questions.flatMap((q) => (Array.isArray(q.aboutIds) ? q.aboutIds.map(String) : [])),
    [questions],
  );
  const about = useLookup(aboutIds);
  const toggle = (key: 'open' | 'decided') => setShow((s) => ({ ...s, [key]: !s[key] }));
  return (
    <>
      <div className="q-filters" role="group" aria-label="Show questions">
        <button
          type="button"
          className="chip q-filter"
          aria-pressed={show.open}
          onClick={() => toggle('open')}
        >
          Open <span className="q-count">{counts.open}</span>
        </button>
        <button
          type="button"
          className="chip q-filter"
          aria-pressed={show.decided}
          onClick={() => toggle('decided')}
        >
          Decided <span className="q-count">{counts.decided}</span>
        </button>
      </div>
      {cards.length === 0 && !props.newQuestion ? (
        <EmptyState
          className="q-empty"
          testId="questions-empty"
          {...(questions.length === 0
            ? {
                sentence: 'No questions yet.',
                action: {
                  label: 'New question',
                  onClick: props.onNew,
                  disabled: ro.off,
                  title: ro.tip.title,
                },
              }
            : { sentence: 'No question is in this state.' })}
        />
      ) : (
        <ul className="q-grid" data-testid="questions-list" aria-labelledby="sessions-questions">
          {props.newQuestion && (
            <li className="q-card q-wide" data-testid="question-new">
              <NewEntryForm
                collection="openQuestions"
                onCreated={props.onCreated}
                onCancel={props.onCancelNew}
              />
            </li>
          )}
          {cards.map((q) => (
            <QuestionCard
              key={q._id}
              question={q}
              about={about}
              expanded={props.open?.id === q._id}
              onPick={() => props.onPick(q._id)}
              onClose={props.onClose}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/** DS-13: one question as an index card. */
function QuestionCard(props: {
  question: Entry;
  about: ReturnType<typeof useLookup>;
  expanded: boolean;
  onPick: () => void;
  onClose: () => void;
}) {
  const q = props.question;
  const id = q._id;
  const undo = useUndo();
  const ro = useWriteGuard();
  const [deciding, setDeciding] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const decided = isDecided(q);
  const decision = typeof q.decision === 'string' ? q.decision : '';
  const title = entryTitle(q);
  const body = typeof q.question === 'string' ? q.question.trim() : '';
  const ids = Array.isArray(q.aboutIds) ? q.aboutIds.map(String) : [];
  const named = ids.flatMap((id) => {
    const hit = props.about.get(id);
    return hit?.title ? [{ id, title: hit.title, inTrash: !!hit.inTrash }] : [];
  });
  const common = { collection: 'openQuestions' as const, id, entry: q };

  /** One undo step that sets the state alone; the decision text stays as it is (A56). */
  const setState = async (state: 'open' | 'decided') => {
    setFailed(null);
    try {
      await saveEntryField(undo, { ...common, path: 'state', value: state, label: 'State' });
    } catch (e) {
      setFailed(plainError(e));
    }
  };

  return (
    <li
      className={`q-card${decided ? ' is-decided' : ''}${props.expanded ? ' q-wide' : ''}`}
      data-testid="question-card"
      data-id={id}
      data-state={decided ? 'decided' : 'open'}
    >
      {decided && (
        <span className="q-stamp" data-testid="question-stamp">
          Decided
        </span>
      )}
      <div className="q-ruled">
        <EntryEditable
          {...common}
          kind="text"
          path="title"
          label="Question"
          allowEmpty={false}
          layout="block"
          className="q-question"
          placeholder={title}
          display={(t) => <Zh text={t || title} actions={false} />}
          testId="question-title"
        />
        {body && body !== title && (
          <EntryEditable
            {...common}
            kind="rich"
            path="question"
            label="Question text"
            className="q-body"
            testId="question-body"
          />
        )}
        {(decided || deciding || decision) && (
          <EntryEditable
            {...common}
            kind="rich"
            path="decision"
            label="Decision"
            allowEmpty={!deciding}
            autoOpen={deciding}
            placeholder="No decision yet."
            className="q-decision"
            testId="question-decision"
            // DS-13: saving the decision Decide opened marks the question decided, in the same step.
            extraPatch={deciding ? () => ({ state: 'decided' }) : undefined}
            onClose={() => setDeciding(false)}
          />
        )}
      </div>
      {/* Never an ID: an About entry whose name has not arrived (or is gone) has no chip. */}
      {named.length > 0 && (
        <ul className="chips q-about" aria-label="About">
          {named.map(({ id, title, inTrash }) => (
            <li key={id} className="chip">
              {title}
              {inTrash ? ' (in the trash)' : ''}
            </li>
          ))}
        </ul>
      )}
      <div className="q-actions">
        {decided ? (
          <button
            type="button"
            className="btn small"
            disabled={ro.off}
            onClick={() => void setState('open')}
            {...ro.tip}
          >
            Open again
          </button>
        ) : (
          !deciding && (
            <button
              type="button"
              className="btn small"
              disabled={ro.off}
              onClick={() => {
                // A decision already written (a question taken back) is kept; Decide stamps it.
                if (decision.trim()) void setState('decided');
                else setDeciding(true);
              }}
              {...ro.tip}
            >
              Decide
            </button>
          )
        )}
        <button
          type="button"
          className="btn small q-more"
          aria-expanded={props.expanded}
          onClick={props.onPick}
        >
          More
        </button>
      </div>
      {failed && (
        <p className="q-error" role="alert">
          Not saved: {failed}
        </p>
      )}
      {props.expanded && (
        <RowEditor
          open={{ collection: 'openQuestions', id }}
          onClose={props.onClose}
          testId="session-row-editor"
        />
      )}
    </li>
  );
}
