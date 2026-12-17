export type RecordingGuideAction = 'exclusions' | 'settings' | 'start' | 'stop';

export interface RecordingGuideChoice {
  label: string;
  description: string;
  action: RecordingGuideAction;
}

/** Build the recording controls shown during the guided introduction. */
export function recordingGuideChoices(trusted: boolean): RecordingGuideChoice[] {
  const choices: RecordingGuideChoice[] = [
    { label: 'Review file exclusions', description: 'Choose which paths Parallax should exclude', action: 'exclusions' },
    { label: 'Open Parallax settings', description: 'Review recording and storage settings', action: 'settings' },
  ];
  if (trusted) choices.push(
    { label: 'Start recording', description: 'Start a session in this workspace', action: 'start' },
    { label: 'Stop recording', description: 'Stop adding events to the current session', action: 'stop' },
  );
  return choices;
}
