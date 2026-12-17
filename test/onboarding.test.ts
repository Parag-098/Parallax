import * as assert from 'assert';
import { recordingGuideChoices } from '../src/core/onboarding';

describe('recording onboarding controls', () => {
  it('offers privacy settings before explicit recording actions in a trusted workspace', () => {
    const choices = recordingGuideChoices(true);
    assert.deepStrictEqual(choices.map(choice => choice.action), ['exclusions', 'settings', 'start', 'stop']);
    assert.ok(choices.every(choice => choice.label && choice.description));
  });

  it('keeps settings available when recording controls are unavailable', () => {
    assert.deepStrictEqual(recordingGuideChoices(false).map(choice => choice.action), ['exclusions', 'settings']);
  });

  it('returns independent choices for each invocation', () => {
    const choices = recordingGuideChoices(true);
    choices[0]!.label = 'changed';
    assert.strictEqual(recordingGuideChoices(true)[0]!.label, 'Review file exclusions');
  });
});
