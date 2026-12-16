// Settings is available from the holder's prompt only while the issuer can Fix or Unfreeze the line.
const openHolderSettings = async (row, { has, tap, until }) => {
    await tap(row);
    const settings = `holder-settings-${row}`;
    await until(() => has(settings), 15000, 'Settings in the holder prompt');
    await tap(settings);
};

const waitForSendOnly = async (row, { has, tap, until }) => {
    // Each prompt describes the line as it was when tapped. Reopen it until sync catches up.
    await until(async () => {
        if (!(await has(row))) return false;
        await tap(row);
        await until(() => has('holder-send'), 10000, 'Send in the holder prompt');
        const settings = await has(`holder-settings-${row}`, 500);
        await tap('holder-cancel');
        await until(async () => !(await has('holder-send-alert', 500)), 10000, 'the prompt to close');
        return !settings;
    }, 90000, `the settings action for ${row} to disappear after sync`);
};

module.exports = { openHolderSettings, waitForSendOnly };
