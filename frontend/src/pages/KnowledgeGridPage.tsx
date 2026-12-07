import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, FileText, Search } from 'lucide-react';
import { knowledgeApi } from '../services/api';
import {
  AboutPopover,
  AlertStrip,
  EmptyState,
  ErrorState,
  LoadingState,
  PageContainer,
  PageHeader,
  Section,
  StatusPill,
  type StatusTone,
} from '../components/ui';
import { errorMessage, humanize, severityTone } from '../lib/format';

/* ---------------------------------------------------------------------------
 * Shapes returned by the knowledge endpoints (only the fields this page reads).
 * ------------------------------------------------------------------------- */

interface GuidelineDoc {
  id: string;
  title: string;
  file_type?: string | null;
  version?: number | string | null;
  status?: string | null;
  visibility?: string | null;
}

interface Contradiction {
  asset_id?: string;
  entity?: string;
  severity?: string | null;
  explanation?: string;
  source_a?: string;
  source_b?: string;
}

interface QueryResult {
  answer?: string;
  abstained?: boolean;
  is_mock?: boolean;
  provider_failure_reason?: string | null;
  citations?: string[];
}

interface GraphData {
  nodes?: unknown[];
  edges?: unknown[];
}

type Loadable<T> = { status: 'loading' } | { status: 'error'; reason: string } | { status: 'ok'; data: T };

const sampleQuestions = [
  'What is the water depth threshold for immediate road closure?',
  'What is the mandated response time for bridge inspection after flood warning?',
  'বন্যা পরিস্থিতিতে কালভার্ট পরিদর্শনের নিয়ম কী?',
  'What is the current price of gold in Bangladesh?', // Abstention test
];

const BANGLA_RE = /[ঀ-৿]/;
const isBangla = (text: string) => BANGLA_RE.test(text);

function docStatusTone(status: string | null | undefined): StatusTone {
  switch ((status ?? '').toLowerCase()) {
    case 'indexed':
      return 'good';
    case 'indexing':
    case 'pending':
      return 'warn';
    case 'failed':
      return 'bad';
    default:
      return 'neutral';
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/* ---------------------------------------------------------------------------
 * Page
 * ------------------------------------------------------------------------- */

export const KnowledgeGridPage: React.FC = () => {
  const [query, setQuery] = useState('');
  const [lastAsked, setLastAsked] = useState('');
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);

  const [documents, setDocuments] = useState<Loadable<GuidelineDoc[]>>({ status: 'loading' });
  const [contradictions, setContradictions] = useState<Loadable<Contradiction[]>>({ status: 'loading' });
  const [graph, setGraph] = useState<Loadable<GraphData>>({ status: 'loading' });

  const loadKnowledgeData = useCallback(async () => {
    setDocuments({ status: 'loading' });
    setContradictions({ status: 'loading' });
    setGraph({ status: 'loading' });

    const [docs, contr, g] = await Promise.allSettled([
      knowledgeApi.listDocuments(),
      knowledgeApi.getContradictions(),
      knowledgeApi.getGraph(),
    ]);

    setDocuments(
      docs.status === 'fulfilled'
        ? { status: 'ok', data: Array.isArray(docs.value) ? docs.value : [] }
        : { status: 'error', reason: errorMessage(docs.reason, 'Could not load the guideline list.') },
    );
    setContradictions(
      contr.status === 'fulfilled'
        ? { status: 'ok', data: Array.isArray(contr.value) ? contr.value : [] }
        : { status: 'error', reason: errorMessage(contr.reason, 'Could not run the contradiction check.') },
    );
    setGraph(
      g.status === 'fulfilled'
        ? { status: 'ok', data: (g.value ?? {}) as GraphData }
        : { status: 'error', reason: errorMessage(g.reason, 'Could not load the knowledge graph.') },
    );
  }, []);

  useEffect(() => {
    loadKnowledgeData();
  }, [loadKnowledgeData]);

  const handleSearch = async (textToSearch?: string) => {
    const q = textToSearch !== undefined ? textToSearch : query;
    if (!q.trim() || isSearching) return;
    setIsSearching(true);
    setQueryResult(null);
    setQueryError(null);
    setLastAsked(q);

    try {
      const res = await knowledgeApi.query(q, 4);
      setQueryResult(res);
    } catch (err) {
      setQueryError(errorMessage(err, 'The knowledge service did not return an answer.'));
    } finally {
      setIsSearching(false);
    }
  };

  const docCount = documents.status === 'ok' ? documents.data.length : null;
  const citations = queryResult?.citations ?? [];

  const retryButton = (
    <button type="button" className="btn btn-secondary" onClick={loadKnowledgeData}>
      Try again
    </button>
  );

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Intelligence"
        title="Knowledge Grid"
        description="Ask the operational guidelines a question and get an answer with page citations."
        actions={
          <AboutPopover title="How answers are produced">
            <p>
              Your question is matched against passages from the ingested operational guidelines and
              engineering procedures. The answer is written only from the passages that were found, and
              every answer cites the document and page it came from.
            </p>
            <p>
              If the guidelines do not contain the answer, the system says so instead of guessing.
            </p>
            <p>
              <strong className="text-ink">Demo mode</strong> means no live language model is configured,
              so the answer is extracted directly from the matching excerpts.
            </p>
            <p>
              The contradiction check compares statements about the same asset or rule across
              documents and flags ones that disagree.
            </p>
            <div className="panel-flat px-4 py-3 text-sm">
              <div className="font-semibold text-ink">Corpus</div>
              <div className="mt-1">
                Guidelines: {docCount === null ? 'not loaded' : docCount}
              </div>
              <div>
                Knowledge graph:{' '}
                {graph.status === 'ok'
                  ? `${plural(graph.data.nodes?.length ?? 0, 'node')}, ${plural(graph.data.edges?.length ?? 0, 'link')}`
                  : graph.status === 'loading'
                    ? 'loading…'
                    : `not available (${graph.reason})`}
              </div>
            </div>
          </AboutPopover>
        }
      />

      {/* ------------------------------------------------------------------ */}
      {/* Ask a question + answer                                           */}
      {/* ------------------------------------------------------------------ */}
      <Section
        title="Ask a question"
        description="Questions can be in English or Bangla. Press Enter to ask."
      >
        <div className="flex max-w-4xl flex-col gap-6">
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-stretch"
            onSubmit={(e) => {
              e.preventDefault();
              handleSearch();
            }}
          >
            <label htmlFor="kg-question" className="sr-only">
              Your question
            </label>
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-faint"
                aria-hidden="true"
              />
              <input
                id="kg-question"
                type="text"
                value={query}
                lang={isBangla(query) ? 'bn' : undefined}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="For example: when must a flooded road be closed?"
                className={`field min-h-[56px] pl-12 text-lg ${isBangla(query) ? 'font-bangla' : ''}`}
                style={{ fontSize: 'var(--text-lg)' }}
              />
            </div>
            <button
              type="submit"
              disabled={isSearching || !query.trim()}
              className="btn btn-primary min-h-[56px] whitespace-nowrap px-8"
            >
              {isSearching ? (
                <>
                  <span
                    className="h-4 w-4 animate-spin rounded-full border-2 border-accent-ink border-t-transparent"
                    aria-hidden="true"
                  />
                  <span>Asking…</span>
                </>
              ) : (
                <span>Ask</span>
              )}
            </button>
          </form>

          <div>
            <div className="field-label">Try a sample question</div>
            <div className="flex flex-wrap gap-2">
              {sampleQuestions.map((q) => {
                const bn = isBangla(q);
                return (
                  <button
                    key={q}
                    type="button"
                    disabled={isSearching}
                    onClick={() => {
                      setQuery(q);
                      handleSearch(q);
                    }}
                    lang={bn ? 'bn' : undefined}
                    className={`btn btn-secondary h-auto whitespace-normal py-2 text-left text-sm font-normal ${bn ? 'font-bangla' : ''}`}
                  >
                    {q}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Answer area */}
          <div aria-live="polite">
            {isSearching && (
              <div className="panel-flat">
                <LoadingState label="Searching the guidelines…" />
              </div>
            )}

            {!isSearching && queryError && (
              <ErrorState
                title="Could not get an answer"
                reason={queryError}
                action={
                  <button type="button" className="btn btn-secondary" onClick={() => handleSearch(lastAsked)}>
                    Try again
                  </button>
                }
              />
            )}

            {!isSearching && !queryError && queryResult && (
              <div className="flex flex-col gap-4">
                {queryResult.provider_failure_reason && (
                  <AlertStrip tone="warn" icon={<AlertTriangle className="h-5 w-5" aria-hidden="true" />}>
                    <p className="font-semibold">
                      Live language model unavailable — answer was extracted from document excerpts.
                    </p>
                    <p className="mt-0.5 text-ink-muted">{queryResult.provider_failure_reason}</p>
                  </AlertStrip>
                )}

                {queryResult.abstained ? (
                  <div
                    role="status"
                    className="rounded-xl border border-status-warn/40 bg-status-warn-soft px-5 py-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill tone="warn" label="Not answered" />
                      {queryResult.is_mock && <StatusPill tone="neutral" label="Demo mode" />}
                    </div>
                    <h3 className="mt-3 text-lg font-semibold text-ink">
                      No answer found in the guidelines
                    </h3>
                    {queryResult.answer && (
                      <p
                        className={`mt-2 text-base leading-relaxed text-ink ${isBangla(queryResult.answer) ? 'font-bangla' : ''}`}
                        lang={isBangla(queryResult.answer) ? 'bn' : undefined}
                      >
                        {queryResult.answer}
                      </p>
                    )}
                    <p className="meta-text mt-2">
                      Rephrase the question or check the guideline list below.
                    </p>
                  </div>
                ) : (
                  <div className="panel-flat px-5 py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill
                        tone={citations.length > 0 ? 'good' : 'neutral'}
                        label={
                          citations.length > 0
                            ? `Grounded in ${plural(citations.length, 'citation')}`
                            : 'No citations returned'
                        }
                      />
                      {queryResult.is_mock && <StatusPill tone="neutral" label="Demo mode" />}
                    </div>
                    <h3 className="section-title mt-3">Answer</h3>
                    <p
                      className={`mt-2 whitespace-pre-line text-base leading-relaxed text-ink ${
                        queryResult.answer && isBangla(queryResult.answer) ? 'font-bangla' : ''
                      }`}
                      lang={queryResult.answer && isBangla(queryResult.answer) ? 'bn' : undefined}
                    >
                      {queryResult.answer || 'The service returned an empty answer.'}
                    </p>
                  </div>
                )}

                {citations.length > 0 && (
                  <div>
                    <h3 className="section-title">Sources</h3>
                    <ol className="mt-2 flex flex-col gap-2">
                      {citations.map((c, idx) => (
                        <li key={`${c}-${idx}`} className="flex items-start gap-3">
                          <span className="w-6 shrink-0 pt-1 text-right font-mono text-sm text-ink-faint">
                            {idx + 1}.
                          </span>
                          <span className="tag break-all font-mono text-sm">{c}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </Section>

      {/* ------------------------------------------------------------------ */}
      {/* Guidelines + contradictions                                       */}
      {/* ------------------------------------------------------------------ */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Section
          title="Guidelines"
          description={
            documents.status === 'ok'
              ? `${plural(documents.data.length, 'document')} available for answers`
              : 'Documents the answers are drawn from'
          }
        >
          {documents.status === 'loading' && <LoadingState label="Loading guidelines…" />}
          {documents.status === 'error' && (
            <ErrorState title="Could not load the guidelines" reason={documents.reason} action={retryButton} />
          )}
          {documents.status === 'ok' &&
            (documents.data.length === 0 ? (
              <EmptyState
                title="No guidelines ingested yet"
                description="Questions cannot be answered until at least one guideline document has been uploaded and indexed. Ask an administrator to upload the operational guidelines, then reload this page."
                action={retryButton}
              />
            ) : (
              <ul className="divide-y divide-line">
                {documents.data.map((doc) => (
                  <li key={doc.id} className="flex items-start justify-between gap-4 py-4 first:pt-0 last:pb-0">
                    <div className="flex min-w-0 items-start gap-3">
                      <FileText className="mt-0.5 h-5 w-5 shrink-0 text-ink-faint" aria-hidden="true" />
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold leading-snug text-ink">{doc.title}</h3>
                        <p className="mt-1 break-all font-mono text-sm text-ink-faint">{doc.id}</p>
                        <p className="mt-1 text-sm text-ink-muted">
                          {[
                            doc.file_type ? String(doc.file_type).toUpperCase() : null,
                            doc.version !== undefined && doc.version !== null ? `Version ${doc.version}` : null,
                            doc.visibility ? `Visibility: ${humanize(doc.visibility)}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>
                    <StatusPill tone={docStatusTone(doc.status)} label={humanize(doc.status ?? 'unknown')} />
                  </li>
                ))}
              </ul>
            ))}
        </Section>

        <Section
          title="Contradictions"
          description={
            contradictions.status === 'ok' && contradictions.data.length > 0
              ? `${plural(contradictions.data.length, 'contradiction')} found between guideline documents.`
              : 'Statements that disagree between two guideline documents.'
          }
        >
          {contradictions.status === 'loading' && <LoadingState label="Checking for contradictions…" />}
          {contradictions.status === 'error' && (
            <ErrorState
              title="Could not run the contradiction check"
              reason={contradictions.reason}
              action={retryButton}
            />
          )}
          {contradictions.status === 'ok' &&
            (contradictions.data.length === 0 ? (
              <EmptyState
                title={
                  docCount !== null
                    ? `No contradictions found across ${plural(docCount, 'guideline')}.`
                    : 'No contradictions found.'
                }
                description="The check compares what each document says about the same asset or rule. Nothing needs resolving right now; it runs again whenever this page loads."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {contradictions.data.map((c, i) => {
                  const entity = c.entity || c.asset_id || 'Unnamed item';
                  return (
                    <li key={`${entity}-${i}`} className="panel-flat flex flex-col gap-2 px-4 py-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="min-w-0 break-words text-base font-semibold text-ink">{entity}</h3>
                        <StatusPill
                          tone={severityTone(c.severity || 'medium')}
                          label={`${humanize(c.severity || 'medium')} severity`}
                        />
                      </div>
                      {c.explanation && (
                        <p className="text-sm leading-relaxed text-ink-muted">{c.explanation}</p>
                      )}
                      {(c.source_a || c.source_b) && (
                        <p className="text-sm text-ink-faint">
                          <span className="text-ink">{c.source_a || 'Unknown document'}</span>
                          {' vs '}
                          <span className="text-ink">{c.source_b || 'Unknown document'}</span>
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            ))}
        </Section>
      </div>
    </PageContainer>
  );
};
