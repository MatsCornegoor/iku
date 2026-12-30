'use client'
import type { InputProps } from 'iku-cms'

/** Example custom input: wraps the default one and shows how close the text is to a target length. */
export function CharacterCount({ value, type, renderDefault }: InputProps<string>) {
  const target: number = type.options.target ?? 160
  const length = value?.length ?? 0
  return (
    <div>
      {renderDefault()}
      <p style={{ marginTop: 4, fontSize: 12, color: length > target ? 'var(--warn)' : 'var(--muted-foreground)' }}>
        {length} of {target} characters
      </p>
    </div>
  )
}
