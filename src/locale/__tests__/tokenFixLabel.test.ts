import fs from 'fs';
import path from 'path';

const directory = path.resolve(__dirname, '..');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
const files = fs.readdirSync(path.join(directory, 'translations')).filter((file) => file.endsWith('.json'));

// The "Fix" button of the token sheet (the dialog of a configuration warning). Its name was the English word
// in the code: each language showed "Fix".
describe('the name of the "Fix" button of the token sheet', () => {
    it('English keeps the word that the button had', () => {
        expect(read('en.json').asset.fix).toBe('Fix');
    });

    it.each(files)('%s has its own short text for it', (file) => {
        const text = read(path.join('translations', file)).asset.fix;
        expect(typeof text).toBe('string');
        expect(text.trim()).toBe(text);
        expect(text).not.toBe('');
        expect(text).not.toMatch(/[\r\n%{}]/);
        // a button: short
        expect(Array.from(text).length).toBeLessThanOrEqual(16);
        if (file !== 'en-AU.json') {
            expect(text).not.toBe('Fix');
        }
    });
});
