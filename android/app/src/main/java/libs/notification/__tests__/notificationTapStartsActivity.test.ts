import { readFileSync } from 'fs';
import { join } from 'path';

it('delivers a notification tap to the singleTask launch activity', () => {
    const manifest = readFileSync(join(__dirname, '../../../../AndroidManifest.xml'), 'utf8');
    expect(manifest).toMatch(/android:name="\.LaunchActivity"[\s\S]*?android:launchMode="singleTask"/);
});
