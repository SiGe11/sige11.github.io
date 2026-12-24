/* The console, reached with `q`. A small shell over the vfs in vfs.js.
   New commands go in COMMANDS below; new files go in vfs.js and are picked
   up here for free (listing, cat, completion). */

import { clip, hardWrap, width } from './text.js';
import { loadNotice, noticeLines, pagerDelta, stepLink, onLink, NOTICE_PATH } from './notice.js';

const CWD = '~';

export function createShell(screen, options = {}) {
    const prompt = `${CWD}$ `;

    const output = [];
    const history = [];
    let historyIndex = 0;      // == history.length means "typing a new line"
    let input = '';
    let caret = 0;
    let scroll = 0;            // lines scrolled back from the bottom
    let pager = null;          // privacynotice's less, while it is up: { blocks, top, max }

    // output
    const print = (...lines) => {
        for (const line of lines) output.push(line);
        scroll = 0;
    };

    function banner() {
        print(
            [{ t: screen.system, c: 'crt-bright' }, { t: ' shell — document mode terminated.', c: 'crt-dim' }],
            [{ t: 'Type ' }, { t: 'help', c: 'crt-bright' }, { t: ' for commands.' }],
            '',
        );
    }

    /** Names in columns that fit the screen, the way ls prints: as many
        rows as it takes, never one row running off the edge. */
    function columns(cells) {
        if (!cells.length) return [];
        const colWidth = Math.max(...cells.map((cell) => cell.t.length)) + 2;
        const perRow = Math.max(1, Math.floor((screen.cols - 2) / colWidth));
        const rows = [];
        for (let i = 0; i < cells.length; i += perRow) {
            rows.push([{ t: '  ' }].concat(
                cells.slice(i, i + perRow).map((cell) => ({ t: cell.t.padEnd(colWidth), c: cell.c })),
            ));
        }
        return rows;
    }

    // file helpers
    function readFile(name, verb) {
        const entry = screen.vfs.find(name);
        if (!entry) {
            print({ t: `${verb}: ${name}: No such file or directory`, c: 'crt-warn' });
            return;
        }
        if (entry.kind === 'exec') {
            print({ t: `${verb}: ${entry.name}: is an executable — run it with ./${entry.name}`, c: 'crt-warn' });
            return;
        }
        print(...entry.read(screen.cols));
    }

    function runFile(name) {
        const entry = screen.vfs.find(name);
        if (!entry) return false;
        if (entry.kind !== 'exec') {
            print({ t: `${entry.name}: Permission denied`, c: 'crt-warn' });
            return true;
        }
        const result = entry.run(screen);
        if (Array.isArray(result)) print(...result);
        return true;
    }

    // commands
    const COMMANDS = {
        help: () => {
            print({ t: 'COMMANDS', c: 'crt-dim' });
            for (const [name, desc] of HELP) {
                print([{ t: '  ' + name.padEnd(19), c: 'crt-bright' }, { t: desc }]);
            }
        },

        ls: (args) => {
            const flags = args.filter((a) => a.startsWith('-')).join('');
            const all = flags.includes('a');
            const long = flags.includes('l');
            const entries = screen.vfs.list(all);

            if (long) {
                for (const e of entries) {
                    print([
                        { t: e.mode + '  ', c: 'crt-dim' },
                        { t: String(e.size).padStart(5) + '  ' },
                        { t: e.date + '  ', c: 'crt-dim' },
                        { t: e.name + (e.kind === 'exec' ? '*' : ''), c: e.kind === 'exec' ? 'crt-bright' : '' },
                    ]);
                }
                return;
            }
            // Plain columns, the way ls actually prints.
            print(...columns(entries.map((e) => ({
                t: e.name + (e.kind === 'exec' ? '*' : ''),
                c: e.kind === 'exec' ? 'crt-bright' : '',
            }))));
        },

        dir: (args) => {
            // DOS spells "show hidden" /a; -a is accepted out of habit.
            const entries = screen.vfs.list(args.some((a) => /^[/-]a/i.test(a)));
            print('');
            for (const e of entries) {
                print([
                    { t: ' ' + e.date + '   ', c: 'crt-dim' },
                    { t: String(e.size).padStart(7) + '  ' },
                    { t: e.name, c: e.kind === 'exec' ? 'crt-bright' : '' },
                ]);
            }
            const bytes = entries.reduce((n, e) => n + e.size, 0);
            print('', { t: `       ${entries.length} File(s)   ${bytes} bytes`, c: 'crt-dim' });
        },

        cat: (args) => {
            if (!args.length) { print({ t: 'cat: missing operand', c: 'crt-warn' }); return; }
            args.forEach((name) => readFile(name, 'cat'));
        },

        // Prints a file when handed one, otherwise echoes its arguments.
        echo: (args) => {
            if (args.length === 1 && screen.vfs.find(args[0])) { readFile(args[0], 'echo'); return; }
            print(args.join(' '));
        },

        clear: () => { output.length = 0; },

        // Opens in a pager, as `less` would: arrows and Space scroll, q
        // quits back to this prompt. Read from /privacy.html on first use,
        // so it opens a moment after the command.
        privacynotice: () => {
            loadNotice().then((blocks) => {
                pager = { blocks, top: 0, max: 0 };
            }, () => {
                print(
                    { t: `privacynotice: cannot read ${NOTICE_PATH}`, c: 'crt-warn' },
                    { t: `Open ${new URL(NOTICE_PATH, location.href).href} in the browser instead.`, c: 'crt-dim' },
                );
            }).then(() => screen.redraw());
        },

        date: () => print(new Date().toString()),
        uname: () => print(`${screen.system} 2.5 viridis i386`),

        exit: () => screen.close(),
    };

    COMMANDS.cls = COMMANDS.clear;
    COMMANDS.quit = COMMANDS.exit;
    COMMANDS[':q'] = COMMANDS.exit;
    COMMANDS['?'] = COMMANDS.help;
    COMMANDS.man = COMMANDS.help;

    /* Every command, aliases on the right. Anything added to COMMANDS
       above belongs here too. */
    const HELP = [
        ['help', 'this list — also ? and man'],
        ['ls [-a] [-l]', 'list the files in this directory'],
        ['dir [/a]', 'the same listing, DOS style'],
        ['cat <file>', 'print a text file'],
        ['echo <file|text>', 'print a text file, or the text you typed'],
        ['./<file>', 'run an executable — also run, exec, sh'],
        ['privacynotice', 'read the privacy notice, as less — q quits'],
        ['date', 'print the date and time'],
        ['uname', 'print the system name and build'],
        ['clear', 'wipe the screen — also cls, Ctrl+L'],
        ['exit', 'leave terminal mode — also quit, :q, ./legacy.sh'],
    ];

    // the read-eval loop
    function submit() {
        const raw = input;
        print([{ t: prompt, c: 'crt-dim' }, { t: raw }]);
        input = '';
        caret = 0;

        const line = raw.trim();
        if (line) {
            history.push(line);
            const [name, ...args] = line.split(/\s+/);

            if (Object.prototype.hasOwnProperty.call(COMMANDS, name)) {
                COMMANDS[name](args);
            } else if (name === 'run' || name === 'exec' || name === 'sh') {
                if (!args.length) {
                    print(
                        { t: `${name}: missing file operand`, c: 'crt-warn' },
                        { t: `Usage: ${name} <file> — \`ls\` shows what there is to run.`, c: 'crt-dim' },
                    );
                } else if (!runFile(args[0])) {
                    print({ t: `${name}: ${clip(args[0], 40)}: No such file`, c: 'crt-warn' });
                }
            } else if (!runFile(name)) {
                print(
                    { t: `${clip(name, 40)}: command not found`, c: 'crt-warn' },
                    { t: 'Try `help`, or `ls` to see the files.', c: 'crt-dim' },
                );
            }
        }
        historyIndex = history.length;
        // A command may have handed the screen to another view (site.sh):
        // redraw whatever is active now, not this shell.
        screen.redraw();
    }

    /** Tab completion over command names and file names. Like bash: a
        unique match completes, several extend to what they share, and only
        when nothing can be added are they listed. Dotfiles stay out of it
        until the word itself starts with a dot.

        Where a command goes, only what can be run is offered: commands
        and executables — and once the word starts with `./` it names a
        file, so the commands drop out (`./ex` is not `exit`).

        The word is the one the caret is at the end of; what follows the
        caret stays as it is. */
    function complete() {
        const tail = input.slice(caret);
        const parts = input.slice(0, caret).split(/\s+/);
        const word = parts[parts.length - 1] || '';
        const bare = (name) => name.replace(/^\.\//, '');
        const prefix = bare(word);
        const files = () => screen.vfs.list(prefix.startsWith('.'));
        const runnable = () => files().filter((e) => e.kind === 'exec').map((e) => './' + e.name);

        let pool;
        if (parts.length > 1) pool = files().map((e) => e.name);
        else if (word.startsWith('./')) pool = runnable();
        else pool = Object.keys(COMMANDS).concat(runnable());

        const hits = pool.filter((c) => bare(c).startsWith(prefix));
        if (!hits.length) return;

        const names = hits.map(bare);
        const shared = names.reduce((a, b) => {
            let i = 0;
            while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
            return a.slice(0, i);
        });

        if (hits.length === 1 || shared.length > prefix.length) {
            const dotted = word.startsWith('./') || hits.every((h) => h.startsWith('./'));
            parts[parts.length - 1] = (dotted ? './' : '') + shared;
            const head = parts.join(' ');
            input = head + tail;
            caret = head.length;
        } else {
            print([{ t: prompt, c: 'crt-dim' }, { t: input }]);
            print(...columns(hits.map((hit) => ({ t: hit, c: 'crt-dim' }))));
        }
        draw();
    }

    /** Pasted (or composed) text goes in at the caret. One line only:
        a newline in the clipboard must not run anything. */
    function paste(text) {
        if (pager) return;               // nothing to paste into in a pager
        const line = String(text).split(/\r?\n/).find((l) => l.trim()) || '';
        const clean = line.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200);
        if (!clean) return;
        input = input.slice(0, caret) + clean + input.slice(caret);
        caret += clean.length;
        draw();
    }

    function recall(delta) {
        if (!history.length) return;
        historyIndex = Math.min(history.length, Math.max(0, historyIndex + delta));
        input = historyIndex === history.length ? '' : history[historyIndex];
        caret = input.length;
        draw();
    }

    // drawing
    function promptLine() {
        const before = input.slice(0, caret);
        const at = input.slice(caret, caret + 1) || ' ';
        const after = input.slice(caret + 1);
        return [
            { t: prompt, c: 'crt-dim' },
            { t: before },
            { t: at, c: 'crt-cursor' },
            { t: after },
        ];
    }

    function draw() {
        if (pager) { drawPager(); return; }

        // A line longer than the tube wraps at its edge, as on a terminal:
        // a long command stays readable and the caret stays on screen.
        const visible = screen.rows - 1;
        const all = output.concat([promptLine()])
            .flatMap((line) => hardWrap(line, screen.cols));
        // Scrolled back no further than the first row at the top.
        scroll = Math.min(scroll, Math.max(0, all.length - visible));
        const end = all.length - scroll;
        const start = Math.max(0, end - visible);
        const lines = all.slice(start, end);
        while (lines.length < visible) lines.push('');
        screen.render(lines.map((l) => screen.pad(l)));
    }

    /** The pager over the whole screen, less-style: the text, `~` past its
        end, and a reverse-video prompt line that says `(END)` at the end. */
    function drawPager() {
        const room = screen.rows - 2;
        const measure = Math.min(Math.max(screen.cols - 4, 30), 72);
        const body = noticeLines(pager.blocks, measure).map((line) => ['  ', ...line]);

        pager.max = Math.max(0, body.length - room);
        pager.top = Math.min(Math.max(0, pager.top), pager.max);

        const lines = body.slice(pager.top, pager.top + room);
        while (lines.length < room) lines.push({ t: '~', c: 'crt-dim' });

        const last = Math.min(body.length, pager.top + room);
        const where = pager.top >= pager.max
            ? ' (END) '
            : ` ${NOTICE_PATH.slice(1)}  lines ${pager.top + 1}-${last}/${body.length}  ${Math.round((last / body.length) * 100)}% `;
        const status = [
            { t: where, c: 'crt-sel' },
            { t: '   ARROWS scroll   SPACE page   ', c: 'crt-dim' },
            { t: 'Q quit', c: 'crt-dim', action: 'quit' },
        ];
        // Only where there is room: `Q quit` is the mouse's way out and
        // must not be pushed off a narrow tube.
        const tab = '   TAB links';
        if (width(status) + tab.length <= screen.cols) status.push({ t: tab, c: 'crt-dim' });
        lines.push(status);
        screen.render(lines.map((l) => screen.pad(l)));
    }

    function closePager() {
        pager = null;
        draw();
        // Tab may have left focus on one of the notice's links, now gone.
        screen.focusField();
    }

    /** less's keys; q (or Esc) goes back to the prompt as it was. Tab is
        not less's: it steps through the links on screen, and Enter then
        follows the one in focus instead of scrolling. */
    function pagerKey(event) {
        if (event.ctrlKey) return false;
        const k = event.key;
        if (k === 'q' || k === 'Q' || k === 'Escape') { closePager(); return true; }
        if (k === 'Tab') { stepLink(screen.root, event.shiftKey); return true; }
        if (k === 'Enter' && onLink(screen.root)) return false;   // the browser follows it

        const delta = pagerDelta(event, Math.max(1, screen.rows - 2));
        if (delta !== null) {
            pager.top += delta;          // clamped when drawn
            draw();
            return true;
        }
        // Other letters do nothing, as in less, and must not reach the page
        // (/ would open Firefox's quick find). F5 and the like still pass.
        return k.length === 1;
    }

    // input
    function key(event) {
        const k = event.key;

        if (pager) return pagerKey(event);

        if (event.ctrlKey) {
            if (k === 'l' || k === 'L') { output.length = 0; draw(); return true; }
            if (k === 'c' || k === 'C') {
                // Ctrl+C is the copy key outside macOS. With a selection on
                // screen the visitor means copy: let the browser have it.
                const selection = window.getSelection && window.getSelection();
                if (selection && !selection.isCollapsed && String(selection)) return false;
                print([{ t: prompt, c: 'crt-dim' }, { t: input }, { t: '^C', c: 'crt-warn' }]);
                input = ''; caret = 0; draw(); return true;
            }
            if (k === 'u' || k === 'U') { input = input.slice(caret); caret = 0; draw(); return true; }
            if (k === 'a' || k === 'A') { caret = 0; draw(); return true; }
            if (k === 'e' || k === 'E') { caret = input.length; draw(); return true; }
            if (k === 'k' || k === 'K') { input = input.slice(0, caret); draw(); return true; }
            return false;
        }

        switch (k) {
            case 'Enter':      submit(); return true;
            case 'Backspace':
                if (caret > 0) { input = input.slice(0, caret - 1) + input.slice(caret); caret -= 1; draw(); }
                return true;
            case 'Delete':
                input = input.slice(0, caret) + input.slice(caret + 1); draw(); return true;
            case 'Tab':        complete(); return true;
            case 'ArrowUp':    recall(-1); return true;
            case 'ArrowDown':  recall(1); return true;
            case 'ArrowLeft':  caret = Math.max(0, caret - 1); draw(); return true;
            case 'ArrowRight': caret = Math.min(input.length, caret + 1); draw(); return true;
            case 'Home':       caret = 0; draw(); return true;
            case 'End':        caret = input.length; draw(); return true;
            case 'PageUp':     scroll += 5; draw(); return true;   // clamped when drawn
            case 'PageDown':   scroll = Math.max(0, scroll - 5); draw(); return true;
            case 'Escape':     input = ''; caret = 0; draw(); return true;
            default:           break;
        }

        if (k.length === 1) {
            input = input.slice(0, caret) + k + input.slice(caret);
            caret += 1;
            draw();
            return true;
        }
        return false;
    }

    return {
        name: 'shell',
        enter() {
            if (options.quiet !== true) banner();
            screen.focusField();
        },
        draw,
        key,
        paste,
        wheel(event) {
            if (pager) pager.top += event.deltaY < 0 ? -3 : 3;
            else scroll = Math.max(0, scroll + (event.deltaY < 0 ? 3 : -3));   // clamped when drawn
            draw();
        },
        /** The pager's clickable `Q quit` (ESC is handled by crt.js). */
        action(name) {
            if (name === 'quit' && pager) closePager();
        },
    };
}
