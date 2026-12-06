import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ApiFailure, compressText, extract, health, type CompressResult, type Input, type Options } from "./api";
import { changeSegments, renderMarkdown } from "./render";

type State =
  | { kind: "empty" }
  | { kind: "working"; step: "Extracting" | "Compressing" }
  | { kind: "error"; message: string }
  | { kind: "result"; result: CompressResult; original: string };

const ACCEPT = ".pdf,.docx,.md,.markdown,.txt";
const NEXT_STEP: Record<string, string> = {
  invalid_input: "Check the input and try again.",
  blocked_url: "Use a public web address that starts with http or https.",
  judge_unavailable: "Turn off \"Remove redundant sentences\" and try again.",
  unauthorized: "Reload the page and try again.",
  too_large: "Try a smaller file or a shorter text.",
  unsupported_type: "Use a PDF, Word (.docx), Markdown (.md) or text (.txt) file.",
  no_text: "The input has no text we could read. Scanned PDFs aren't supported.",
  rate_limited: "Wait a minute and try again.",
  fetch_failed: "Check the link opens in your browser, or paste the text instead.",
  disabled: "This is turned off right now. Pasting text still works.",
  network: "Check your connection and try again.",
};

const isSingleUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

export function App() {
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pastedUrl, setPastedUrl] = useState<string | null>(null);
  const [level, setLevel] = useState<Options["level"]>("light");
  const [bold, setBold] = useState(false);
  const [useJudge, setUseJudge] = useState(false);
  const [dropRefs, setDropRefs] = useState(false);
  const [judgeAvailable, setJudgeAvailable] = useState(false);
  const [state, setState] = useState<State>({ kind: "empty" });
  const [showChanges, setShowChanges] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const ids = { text: useId(), link: useId(), level: useId(), bold: useId(), judge: useId(), drop: useId(), refs: useId() };

  useEffect(() => {
    health()
      .then((h) => setJudgeAvailable(h.judge))
      .catch(() => setJudgeAvailable(false));
  }, []);

  const input: Input | null = file ? { kind: "file", file } : link.trim() ? { kind: "url", url: link.trim() } : text.trim() ? { kind: "text", text } : null;

  const choose = (kind: "file" | "link" | "text") => {
    if (kind !== "file") setFile(null);
    if (kind !== "link") setLink("");
    if (kind !== "text") setText("");
    setPastedUrl(null);
  };

  const pickFile = (f: File | undefined | null) => {
    if (!f) return;
    choose("file");
    setFile(f);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length > 1) {
      setState({ kind: "error", message: "Drop one file at a time." });
      return;
    }
    pickFile(e.dataTransfer.files[0]);
  };

  const onDropKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.current?.click();
    }
  };

  async function run() {
    if (!input) return;
    setShowChanges(false);
    setShowOriginal(false);
    setCopied(false);
    try {
      let original: string;
      let source = undefined;
      if (input.kind === "text") {
        original = input.text;
      } else {
        setState({ kind: "working", step: "Extracting" });
        const ex = await extract(input);
        original = ex.text;
        source = ex.source;
      }
      setState({ kind: "working", step: "Compressing" });
      const result = await compressText(original, { level, bold: bold ? "markdown" : false, judge: useJudge ? "jev" : "none", dropReferences: dropRefs });
      if (source) result.source = source;
      setState({ kind: "result", result, original });
    } catch (e) {
      const f = e instanceof ApiFailure ? e : new ApiFailure("internal", "Something went wrong.");
      setState({ kind: "error", message: `${f.message} ${NEXT_STEP[f.code] ?? "Try again."}`.trim() });
    }
  }

  const result = state.kind === "result" ? state.result : null;
  const percent = result ? Math.round((1 - result.stats.wordsAfter / Math.max(1, result.stats.wordsBefore)) * 100) : 0;

  const copy = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(result.text);
    setCopied(true);
  };
  const download = () => {
    if (!result) return;
    const blob = new Blob([result.text], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    const base = (result.source.name ?? result.source.title ?? "text").replace(/\.[a-z0-9]+$/i, "").replace(/[^\w.-]+/g, "-").slice(0, 60) || "text";
    a.download = `${base}-short.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="tool">
      <section className="panel" aria-labelledby="input-heading">
        <h2 id="input-heading">Your text</h2>

        <div
          id={ids.drop}
          className={`drop${dragging ? " dragging" : ""}`}
          role="button"
          tabIndex={0}
          aria-label="Choose a file: PDF, Word, Markdown or text. You can also drop it here."
          onClick={() => fileInput.current?.click()}
          onKeyDown={onDropKey}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          {file ? (
            <span>
              <strong>{file.name}</strong> ({Math.max(1, Math.round(file.size / 1024))} KB).{" "}
              <button
                type="button"
                className="link"
                onClick={(e) => {
                  e.stopPropagation();
                  setFile(null);
                }}
              >
                Remove
              </button>
            </span>
          ) : (
            <span>Drop a file here, or click to choose one. PDF, Word (.docx), Markdown or text.</span>
          )}
          <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => pickFile(e.target.files?.[0])} aria-hidden="true" tabIndex={-1} />
        </div>

        <label htmlFor={ids.text}>Or paste text</label>
        <textarea
          id={ids.text}
          rows={8}
          value={text}
          onChange={(e) => {
            if (e.target.value) choose("text");
            setText(e.target.value);
            setPastedUrl(isSingleUrl(e.target.value) ? e.target.value.trim() : null);
          }}
          placeholder="Paste or type text here."
        />
        {pastedUrl && (
          <p className="hint" role="status">
            That looks like a link.{" "}
            <button
              type="button"
              className="link"
              onClick={() => {
                choose("link");
                setLink(pastedUrl);
              }}
            >
              Fetch the page instead
            </button>
          </p>
        )}

        <label htmlFor={ids.link}>Or paste a link</label>
        <input
          id={ids.link}
          type="url"
          inputMode="url"
          value={link}
          placeholder="https://"
          onChange={(e) => {
            if (e.target.value) choose("link");
            setLink(e.target.value);
          }}
        />

        <fieldset className="options">
          <legend>Options</legend>
          <div className="row">
            <label htmlFor={ids.level}>Level</label>
            <select id={ids.level} value={level} onChange={(e) => setLevel(e.target.value as Options["level"])}>
              <option value="light">Light</option>
              <option value="aggressive">Aggressive (also removes "the", "a" and some "that")</option>
            </select>
          </div>
          <div className="row">
            <input id={ids.bold} type="checkbox" checked={bold} onChange={(e) => setBold(e.target.checked)} />
            <label htmlFor={ids.bold}>Bold first letters</label>
          </div>
          <div className="row">
            <input id={ids.refs} type="checkbox" checked={dropRefs} onChange={(e) => setDropRefs(e.target.checked)} />
            <label htmlFor={ids.refs}>Remove reference list</label>
          </div>
          {judgeAvailable && (
            <div className="row">
              <input id={ids.judge} type="checkbox" checked={useJudge} onChange={(e) => setUseJudge(e.target.checked)} aria-describedby={`${ids.judge}-note`} />
              <label htmlFor={ids.judge}>Remove redundant sentences</label>
              <p id={`${ids.judge}-note`} className="hint">
                Sends your text to an outside service (Jev).
              </p>
            </div>
          )}
        </fieldset>

        <button type="button" className="primary" disabled={!input || state.kind === "working"} onClick={run}>
          Shorten
        </button>
      </section>

      <section className="panel" aria-labelledby="result-heading" aria-live="polite" aria-busy={state.kind === "working"}>
        <h2 id="result-heading">Result</h2>
        {state.kind === "empty" && <p className="muted">Your shorter text appears here.</p>}
        {state.kind === "working" && <p className="working">{state.step}…</p>}
        {state.kind === "error" && (
          <p className="error" role="alert">
            {state.message}
          </p>
        )}
        {state.kind === "result" && result && (
          <>
            <p className="stats">
              {result.stats.wordsBefore.toLocaleString()} words → {result.stats.wordsAfter.toLocaleString()} words, {percent}% shorter, {result.stats.ms} ms
              {result.source.title ? ` · ${result.source.title}` : ""}
            </p>
            {result.stats.referencesWords ? (
              <p className="hint">Includes {result.stats.referencesWords.toLocaleString()} words removed from the reference list.</p>
            ) : null}
            {result.judgeFailures > 0 && <p className="hint">Some paragraphs were left as they were because the outside service didn't answer.</p>}
            <div className="actions">
              <button type="button" onClick={copy}>
                {copied ? "Copied" : "Copy"}
              </button>
              <button type="button" onClick={download}>
                Download (.md)
              </button>
              <label>
                <input type="checkbox" checked={showChanges} onChange={(e) => setShowChanges(e.target.checked)} /> Show changes
              </label>
              <label>
                <input type="checkbox" checked={showOriginal} onChange={(e) => setShowOriginal(e.target.checked)} /> Show original
              </label>
            </div>
            <div className={showOriginal ? "compare" : undefined}>
              {showOriginal && (
                <article className="output original" aria-label="Original text">
                  <pre>{state.original}</pre>
                </article>
              )}
              {showChanges ? (
                <article className="output changes" aria-label="Changes">
                  <pre>
                    {changeSegments(state.original, result.edits ?? []).map((s, i) =>
                      s.kind === "same" ? (
                        <span key={i}>{s.text}</span>
                      ) : s.kind === "del" ? (
                        <del key={i} title={s.rule}>
                          {s.text}
                        </del>
                      ) : (
                        <ins key={i} title={s.rule}>
                          {s.text}
                        </ins>
                      ),
                    )}
                  </pre>
                </article>
              ) : (
                <article className="output" aria-label="Shortened text" dangerouslySetInnerHTML={{ __html: renderMarkdown(result.text) }} />
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
