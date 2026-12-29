// The receiver runs entirely against in-memory doubles. No network or Google account is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../scripts/inquiry/Code.gs', import.meta.url), 'utf8');
const photoshoot = 'Photoshoot (San Jose, CA)';
const other = '__other_option__';
const id = 'a'.repeat(32);
const choices = new Map([
    [685497781, [photoshoot, 'Photo Editing', 'Website Design', 'Advice']],
    [581662367, ['Portraits', 'Other']],
    [561137791, ['Instagram', 'Google']],
]);
function receiver() {
    const submissions = [];
    const cache = new Map();
    const items = [];
    const form = {
        getPublishedUrl: () => 'https://docs.google.com/forms/d/e/1FAIpQLScDb_rED6Yhch5NyzGZmKO_rNjGK6y7ZpfOf2-mS-5jS5yRuA/viewform',
        getId: () => 'bound-form',
        isAcceptingResponses: () => true,
        getItems: () => items,
        createResponse() {
            const answers = new Map();
            return {
                withItemResponse([key, value]) { answers.set(key, value); return this; },
                submit() { submissions.push(answers); return { getId: () => 'saved' }; },
            };
        },
    };
    let formId;
    const context = vm.createContext({
        FormApp: { getActiveForm: () => form, openById(key) { assert.equal(key, 'bound-form'); return form; } },
        PropertiesService: { getScriptProperties: () => ({
            setProperty(key, value) { formId = value; }, getProperty: () => formId,
        }) },
        CacheService: { getScriptCache: () => ({ get: key => cache.get(key), put: (key, value) => cache.set(key, value) }) },
        LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
        ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) },
    });
    vm.runInContext(code, context);
    for (const [, key, type, required] of vm.runInContext('Object.values(sections).flat()', context)) {
        items.push({
            getId: () => key,
            ['as' + type + 'Item']: () => ({
                isRequired: () => required,
                getChoices: () => choices.get(key).map(value => ({ getValue: () => value })),
                hasOtherOption: () => key === 685497781 || key === 561137791,
                createResponse: value => [key, value],
            }),
        });
    }
    context.setup();
    const post = parameter => context.doPost({ parameter, contentLength: 1000 });
    return { post, form, submissions, health: () => context.doGet() };
}

function inquiry(kind, fields) {
    const data = { requestId: id, 'entry.2005620554': 'Example', 'entry.1045781291': 'name@example.com', 'entry.265513338': kind };
    for (const [entry, value] of Object.entries(fields)) data['entry.' + entry] = value;
    return data;
}

for (const [kind, fields, expected] of [
    [photoshoot, {1273134022:'Other', 2128400880:'San Jose', 1757351339:'2028-02-29'}, [581662367, 'Other']],
    ['Photo Editing', {356648441:'Color', 585221672:'5'}, [755256763, '5']],
    ['Website Design', {1595699733:'Portfolio', 1678801728:'Gallery'}, [566946228, 'Gallery']],
    ['Advice', {1891019605:'Lenses'}, [674468563, 'Lenses']],
    [other, {'265513338.other_option_response':'Prints', 1129953889:'Custom size'}, [286922650, 'Custom size']],
]) {
    test('Receiver maps ' + kind + ' and handles a repeated request', () => {
        const { post, submissions, health } = receiver();
        assert.equal(health().ok, true);
        assert.equal(submissions.length, 0);
        const data = inquiry(kind, {...fields, 445296389:other, '445296389.other_option_response':'Workshop'});
        assert.deepEqual(post(data), { ok:true, requestId:id });
        assert.equal(post(data).ok, true);
        assert.equal(submissions.length, 1);
        const answers = submissions[0];
        assert.equal(answers.get(expected[0]), expected[1]);
        assert.equal(answers.get(685497781), kind === other ? 'Prints' : kind);
        assert.equal(answers.get(561137791), 'Workshop');
        if (kind === photoshoot) {
            const date = answers.get(860051148);
            assert.deepEqual([date.getFullYear(), date.getMonth(), date.getDate()], [2028, 1, 29]);
        }
    });
}

test('Receiver rejects missing, malformed and inactive fields before attempting to save', () => {
    const { post, submissions } = receiver();
    for (const data of [
        inquiry(photoshoot, {1273134022:'Portraits'}),
        inquiry(photoshoot, {1273134022:'Invalid', 2128400880:'San Jose'}),
        inquiry(photoshoot, {1273134022:'Portraits', 2128400880:'San Jose', 1757351339:'2027-02-29'}),
        inquiry('Website Design', {1678801728:'Gallery'}),
        inquiry('Photo Editing', {356648441:'Color'}),
        inquiry('Advice', {1891019605:' '}),
        inquiry('Advice', {1891019605:'Help', 1129953889:'Stale'}),
        inquiry('Advice', {1891019605:'Help', 1045781291:'bad'}),
        inquiry(other, {1129953889:'Missing write-in'}),
        inquiry(other, {'265513338.other_option_response':'Prints'}),
        inquiry(other, {'265513338.other_option_response':'Advice', 1129953889:'Ambiguous'}),
    ]) assert.equal(post(data).error, 'invalid');
    assert.equal(submissions.length, 0);
});

test('Closed or unconfirmed submissions cannot produce a successful receipt', () => {
    const { post, form } = receiver();
    const data = inquiry('Advice', {1891019605:'Lenses'});
    form.isAcceptingResponses = () => false;
    assert.equal(post(data).error, 'closed');
    form.isAcceptingResponses = () => true;
    form.createResponse = () => ({ withItemResponse() {}, submit: () => ({ getId: () => null }) });
    assert.equal(post(data).error, 'unconfirmed');
});
