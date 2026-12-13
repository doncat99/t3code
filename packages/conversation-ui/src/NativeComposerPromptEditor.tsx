import { useRef, useState, type RefObject, type ClipboardEvent } from "react";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../../../apps/web/src/components/ComposerPromptEditorTiptap";
import { NativeConversationProvider } from "./NativeConversationProvider";
const EMPTY_CONTEXT = new Map();
const EMPTY_SKILLS: never[] = [];
export interface NativeComposerPromptEditorProps {
  testId?: string;
  value: string;
  onChange: (value: string, cursor: number) => void;
  onSelectionChange?: (value: string, cursor: number) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  onPaste?: (event: ClipboardEvent<HTMLElement>) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  containerClassName?: string;
  ariaLabel?: string;
  draftKey?: string;
  suggestionListId?: string;
  activeSuggestionId?: string;
  editorRef?: RefObject<ComposerPromptEditorHandle | null>;
}
export function NativeComposerPromptEditor({
  testId,
  value,
  onChange,
  onSelectionChange,
  onKeyDown,
  onPaste,
  placeholder = "",
  disabled = false,
  className,
  containerClassName,
  ariaLabel,
  draftKey,
  suggestionListId,
  activeSuggestionId,
  editorRef,
}: NativeComposerPromptEditorProps) {
  const internalRef = useRef<ComposerPromptEditorHandle | null>(null);
  const [cursor, setCursor] = useState(value.length);
  return (
    <NativeConversationProvider>
      <ComposerPromptEditorTiptap
        {...(testId === undefined ? {} : { testId })}
        value={value}
        cursor={Math.min(cursor, value.length)}
        contextRecords={EMPTY_CONTEXT}
        skills={EMPTY_SKILLS}
        richTextEnabled
        disabled={disabled}
        placeholder={placeholder}
        {...(ariaLabel === undefined ? {} : { ariaLabel })}
        {...(className === undefined ? {} : { className })}
        {...(containerClassName === undefined ? {} : { containerClassName })}
        {...(draftKey === undefined ? {} : { draftKey })}
        {...(suggestionListId === undefined ? {} : { suggestionListId })}
        {...(activeSuggestionId === undefined ? {} : { activeSuggestionId })}
        editorRef={editorRef ?? internalRef}
        onChange={(nextValue, nextCursor, _expanded, _adjacent, _ids, textChanged) => {
          setCursor(nextCursor);
          if (textChanged) onChange(nextValue, nextCursor);
          onSelectionChange?.(nextValue, nextCursor);
        }}
        onCommandKeyDown={(_key, event) => {
          if (event.isComposing || event.keyCode === 229) return false;
          onKeyDown?.(event);
          return event.defaultPrevented;
        }}
        onPaste={(event) => onPaste?.(event)}
      />
    </NativeConversationProvider>
  );
}
