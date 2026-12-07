/**
 * Rows added to the menu you get by long-pressing a message, for any plugin.
 *
 * Discord loads that menu on demand (openLazy, key MessageLongPressActionSheet). When it opens,
 * each plugin's rows for that message are added after Discord's own, as copies of one of its
 * rows so they look the same. (Deltalogger has its own copy of this from before.)
 */
import { after, before } from "@lib/api/patcher";
import { findByProps } from "@metro/wrappers";

export interface MenuRow {
    key: string;
    label: string;
    onPress: () => void;
}

type Provider = (message: any) => MenuRow[] | undefined;

const providers = new Set<Provider>();
let unpatch: (() => void) | undefined;
export const messageMenuStatus = { found: false, opened: 0 };

const close = (sheets: any) => {
    try {
        sheets.hideActionSheet?.();
    } catch { }
};

function addRows(React: any, tree: any, rows: MenuRow[], sheets: any) {
    const isRow = (node: any) => !!node?.props && typeof node.props.label === "string" && typeof node.props.onPress === "function";
    let done = false;
    const visit = (node: any, depth: number): any => {
        if (done || !node || typeof node !== "object" || depth > 30) return node;
        if (Array.isArray(node)) {
            const found = node.filter(isRow);
            if (found.length) {
                done = true;
                const have = new Set(node.map((n: any) => n?.key));
                const extra = rows.filter(r => !have.has(`deltacord-${r.key}`)).map(r => React.cloneElement(found[0], {
                    key: `deltacord-${r.key}`,
                    label: r.label,
                    // Some rows have an icon or a description of their own; those don't fit ours.
                    icon: undefined,
                    subLabel: undefined,
                    onPress: () => {
                        close(sheets);
                        // After the menu has closed, so anything the row opens isn't covered.
                        setTimeout(r.onPress, 250);
                    },
                }));
                return extra.length ? [...node, ...extra] : node;
            }
            let changed = false;
            const next = node.map(child => {
                const out = visit(child, depth + 1);
                if (out !== child) changed = true;
                return out;
            });
            return changed ? next : node;
        }
        if (node.props) {
            for (const prop of ["children", "items"]) {
                const child = node.props[prop];
                if (!child || typeof child !== "object") continue;
                const out = visit(child, depth + 1);
                if (out !== child) return React.cloneElement(node, { [prop]: out });
            }
        }
        return node;
    };
    return visit(tree, 0);
}

function start() {
    const sheets = findByProps("openLazy", "hideActionSheet");
    if (typeof sheets?.openLazy !== "function") {
        console.error("[Deltacord] Couldn't find Discord's menus; message menu rows are off");
        return;
    }
    messageMenuStatus.found = true;
    const React = require("react");
    let undoMenu: (() => unknown) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const drop = () => {
        undoMenu?.();
        undoMenu = undefined;
        if (timer) clearTimeout(timer);
    };
    const unpatchOpen = before("openLazy", sheets, (args: any[]) => {
        try {
            drop();
            const [component, key, context] = args;
            const message = context?.message;
            if (key !== "MessageLongPressActionSheet" || !message?.id || typeof component?.then !== "function") return;
            const rows: MenuRow[] = [];
            for (const provider of providers) {
                try {
                    rows.push(...(provider(message) ?? []));
                } catch { }
            }
            if (!rows.length) return;
            messageMenuStatus.opened++;
            component.then((module: any) => {
                if (!module || typeof module.default !== "function") return;
                // Kept while this menu is open (it can redraw); removed when the next one opens.
                undoMenu = after("default", module, (_: any, tree: any) => {
                    try {
                        return addRows(React, tree, rows, sheets);
                    } catch {
                        return tree;
                    }
                });
                timer = setTimeout(drop, 60_000);
            });
        } catch { }
    });
    unpatch = () => {
        unpatchOpen();
        drop();
    };
}

/** Adds rows to the message menu while the plugin is on. Returns how to take them away. */
export function onMessageMenu(provider: Provider): () => void {
    providers.add(provider);
    if (!unpatch) start();
    return () => {
        providers.delete(provider);
        if (!providers.size) {
            unpatch?.();
            unpatch = undefined;
        }
    };
}
