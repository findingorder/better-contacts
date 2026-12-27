import { useRef } from "react";
import { defaultFindImagePrompt, findImagePlaceholders, maxFindImagePromptLength } from "./askPrompts";

/**
 * The wording of Ask {agent} to Find Image, which the user may change. An empty prompt means the default, so the
 * default can improve in later versions for anyone who has not changed it.
 */
export function FindImagePromptSettings({ agentName, prompt, onChange }: { agentName: string; prompt: string; onChange: (prompt: string) => void }) {
  const textArea = useRef<HTMLTextAreaElement>(null);
  const shown = prompt.trim() ? prompt : defaultFindImagePrompt;
  const isDefault = shown.trim() === defaultFindImagePrompt;
  const change = (text: string) => onChange(text.trim() === defaultFindImagePrompt ? "" : text);

  function insert(token: string) {
    const field = textArea.current;
    const start = field?.selectionStart ?? shown.length;
    const end = field?.selectionEnd ?? shown.length;
    change(shown.slice(0, start) + token + shown.slice(end));
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  return <section className="settings-group find-image-prompt-settings" aria-labelledby="find-image-prompt-heading">
    <h2 id="find-image-prompt-heading">Find Image prompt</h2>
    <p>What {agentName} is asked when you choose <strong>Ask {agentName} to Find Image</strong> on a contact.</p>
    <textarea ref={textArea} aria-labelledby="find-image-prompt-heading" rows={6} maxLength={maxFindImagePromptLength}
      value={shown} onChange={(event) => change(event.target.value)} />
    <div className="find-image-prompt-actions">
      <button type="button" disabled={isDefault} onClick={() => onChange("")}>Reset to Default</button>
    </div>
    <div className="contacts-setting-label" id="find-image-placeholders-label">Placeholders, replaced with the contact's details (click one to insert it)</div>
    <ul className="find-image-placeholders" aria-labelledby="find-image-placeholders-label">
      {findImagePlaceholders.map(({ token, description }) => <li key={token}>
        <button type="button" onClick={() => insert(token)}><code>{token}</code></button><span>{description}</span>
      </li>)}
    </ul>
  </section>;
}
