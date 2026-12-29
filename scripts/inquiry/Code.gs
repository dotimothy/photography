// Bind this script to the existing TheDoShoots Google Form. Run setup() in the editor once.
const PUBLIC_ID = '1FAIpQLScDb_rED6Yhch5NyzGZmKO_rNjGK6y7ZpfOf2-mS-5jS5yRuA';
const OTHER = '__other_option__';

// Public entry IDs and Apps Script item IDs are different. Each group is one form section.
// [entry ID, item ID, item type, required]
const sections = {
    common: [
        [2005620554, 1633920210, 'Text', true], // Name
        [1045781291, 227649005, 'Text', true], // Email
        [1166974658, 1770822543, 'Text', false], // Phone Number
        [265513338, 685497781, 'MultipleChoice', true], // Type of Inquiry:
    ],
    'Photoshoot (San Jose, CA)': [
        [1273134022, 581662367, 'List', true], // Session Type
        [1757351339, 860051148, 'Date', false], // Preferred Date
        [2103609511, 1426638984, 'Date', false], // Alternative Date
        [1426644540, 263087005, 'MultipleChoice', false], // Preferred Time
        [2128400880, 2000678458, 'Text', true], // Preferred Location
        [1093411399, 541963521, 'Text', false], // Number Of Participants
        [465858987, 1860207785, 'List', false], // Estimated Budget
    ],
    'Photo Editing': [
        [356648441, 1571562710, 'Text', true], // Type Of Editing Needed
        [585221672, 755256763, 'Text', true], // Approximate Number Of Photos
        [1673994101, 81418074, 'Text', false], // Preferred Editing Style
        [1828245316, 1261093954, 'Date', false], // Desired Completion Date
        [1744879474, 1965786238, 'Text', false], // Estimated Budget
    ],
    'Website Design': [
        [1595699733, 1518821414, 'Text', true], // Type Of Website
        [897213255, 724960621, 'Text', false], // Existing Website URL (Optional)
        [1678801728, 566946228, 'Text', true], // Features Needed
        [1639249358, 1410830138, 'Date', false], // Desired Launch Date
        [1698204270, 1100461736, 'Text', false], // Estimated Budget
    ],
    'Advice': [
        [1942060109, 895546103, 'Text', false], // Topic Of Interest
        [1540611486, 1259650596, 'Text', false], // Current Experience Level
        [1891019605, 674468563, 'ParagraphText', true], // What Would You Like Help With?
    ],
    '__other_option__': [
        [1129953889, 286922650, 'ParagraphText', true], // Please describe your inquiry
    ],
    'additional': [
        [839337160, 1846923513, 'ParagraphText', false], // How can I help you?
        [573780246, 754525602, 'ParagraphText', false], // Inspiration Or Reference Links (Optional)
        [1745300604, 931814214, 'MultipleChoice', false], // Preferred Contact Method
        [445296389, 561137791, 'MultipleChoice', false], // How Did You Hear About Me? (Optional)
    ],
};

function setup() {
    const form = FormApp.getActiveForm();
    if (!form || !form.getPublishedUrl().includes('/d/e/' + PUBLIC_ID + '/')) {
        throw new Error('Run setup from the original TheDoShoots inquiry form.');
    }
    const items = itemsById(form);
    for (const section of Object.values(sections)) {
        for (const [, id, type, required] of section) {
            const item = items[id]['as' + type + 'Item']();
            if (item.isRequired() !== required) throw new Error('Check required status for ' + item.getTitle());
        }
    }
    PropertiesService.getScriptProperties().setProperty('FORM_ID', form.getId());
}

function itemsById(form) {
    const items = {};
    for (const item of form.getItems()) items[item.getId()] = item;
    return items;
}

function invalid() {
    throw new Error('invalid');
}

function dateAnswer(value) {
    if (!/^\d{4}-\d\d-\d\d$/.test(value)) invalid();
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day, 12);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) invalid();
    return date;
}

function buildResponse(form, answers) {
    const kind = answers['entry.265513338'];
    if (!Object.prototype.hasOwnProperty.call(sections, kind) || kind === 'common' || kind === 'additional') invalid();
    if (!/^[^\s@]+@[^\s@]+$/.test(answers['entry.1045781291'] || '')) invalid();

    const items = itemsById(form);
    const response = form.createResponse();
    const allowed = new Set(['requestId']);
    for (const [entry, id, type, required] of [...sections.common, ...sections[kind], ...sections.additional]) {
        const key = 'entry.' + entry;
        allowed.add(key);
        let value = (answers[key] || '').trim();
        if (required && !value) invalid();
        if (!value) continue;
        const item = items[id]['as' + type + 'Item']();
        if (type === 'Date') value = dateAnswer(value);
        if (type === 'MultipleChoice' || type === 'List') {
            const choices = item.getChoices().map(choice => choice.getValue());
            if (value === OTHER && type === 'MultipleChoice' && item.hasOtherOption()) {
                const writeIn = key + '.other_option_response';
                allowed.add(writeIn);
                value = (answers[writeIn] || '').trim();
                if (!value || choices.includes(value)) invalid();
            } else if (!choices.includes(value)) invalid();
        }
        response.withItemResponse(item.createResponse(value));
    }
    if (Object.keys(answers).some(key => !allowed.has(key))) invalid();
    return response;
}

function reply(requestId, error) {
    return ContentService.createTextOutput(JSON.stringify({ requestId, ok: !error, error }))
        .setMimeType(ContentService.MimeType.JSON);
}

// Public readiness check. No answers, response IDs or form settings are returned.
function doGet() {
    const id = PropertiesService.getScriptProperties().getProperty('FORM_ID');
    return reply(null, id && FormApp.openById(id).isAcceptingResponses() ? null : 'closed');
}

function doPost(event) {
    const input = event.parameter;
    const requestId = input.requestId;
    if (!/^[a-f0-9]{32}$/.test(requestId || '') || event.contentLength > 100000) return reply(null, 'invalid');
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) return reply(requestId, 'busy');
    try {
        // Prevent a retry after a lost acknowledgement from creating a second response.
        const cache = CacheService.getScriptCache();
        if (cache.get(requestId)) return reply(requestId);
        const id = PropertiesService.getScriptProperties().getProperty('FORM_ID');
        const form = FormApp.openById(id);
        if (!form.isAcceptingResponses()) return reply(requestId, 'closed');
        const response = buildResponse(form, input);
        if (!response.submit().getId()) return reply(requestId, 'unconfirmed');
        cache.put(requestId, 'saved', 21600);
        return reply(requestId);
    } catch (error) {
        return reply(requestId, error.message === 'invalid' ? 'invalid' : 'unconfirmed');
    } finally {
        lock.releaseLock();
    }
}
