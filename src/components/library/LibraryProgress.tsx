import type { ReactElement } from 'react';

export function LibraryProgress({ value }: { value: number }): ReactElement {
  return (
    <progress
      aria-hidden="true"
      max={100}
      value={value}
      className="block h-[3px] w-full appearance-none overflow-hidden rounded-full border-0 bg-m3e-container-highest [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-m3e-primary [&::-webkit-progress-bar]:bg-m3e-container-highest [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-m3e-primary"
    />
  );
}
