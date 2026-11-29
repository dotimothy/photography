// Hand clicks can focus a field but cannot summon a system keyboard.
export function handKeyboard(field, close) {
    const doc = field.ownerDocument;
    const board = doc.createElement('div');
    board.className = 'hand-keyboard';
    board.setAttribute('role', 'group');
    board.setAttribute('aria-label', 'Hand Keyboard');
    const preview = doc.createElement('output');
    const keys = doc.createElement('div');
    keys.className = 'hand-keyboard-keys';
    board.append(preview, keys);
    const numeric = field.type === 'number';
    let value = field.value;
    let start = field.selectionStart ?? value.length, end = field.selectionEnd ?? start;
    let symbols = false, upper = false;
    function showValue() {
        preview.textContent = field.type === 'password' ? '•'.repeat(value.length) : value;
        preview.scrollLeft = preview.scrollWidth;
    }
    function insert(text) {
        const next = value.slice(0, start) + text + value.slice(end);
        if (text && field.maxLength >= 0 && next.length > field.maxLength) return;
        value = next;
        start += text.length;
        end = start;
        showValue();
    }
    function key(label, action) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.onclick = action;
        keys.append(button);
    }
    function render() {
        keys.replaceChildren();
        const letters = upper ? 'QWERTYUIOPASDFGHJKLZXCVBNM' : 'qwertyuiopasdfghjklzxcvbnm';
        const punctuation = "1234567890.,?!@#$%&*-_+=/:;()[]{}<>|^~'\"\\";
        let chars = letters;
        if (symbols) chars = punctuation;
        if (numeric) chars = '1234567890.-';
        for (const char of chars) key(char, () => insert(char));
        if (!numeric) {
            key(symbols ? 'ABC' : '123', () => { symbols = !symbols; render(); });
            if (!symbols) key('Shift', () => { upper = !upper; render(); });
            key('Space', () => insert(' '));
        }
        key('Delete', () => { if (start === end) start = Math.max(0, start - 1); insert(''); });
        key('Clear', () => { start = 0; end = value.length; insert(''); });
        key('Cancel', close);
        key('Done', () => {
            field.value = value;
            field.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
            field.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
            close();
            field.focus({ preventScroll: true });
        });
    }
    render();
    showValue();
    return board;
}
