/*
 * ChannelStats, a Vencord plugin
 * Copyright (c) 2026 lucas.vmm
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { definePluginSettings } from "@api/Settings";
import { classNameFactory } from "@utils/css";
import { useAwaiter } from "@utils/react";
import definePlugin, { OptionType } from "@utils/types";
import { Channel, RenderModalProps } from "@vencord/discord-types";
import { ChannelStore, Menu, MessageStore, Modal, openModal, RestAPI, SelectedChannelStore } from "@webpack/common";

export const AUTHOR = { name: "lucas.vmm", id: 418195992605884427n };

const cl = classNameFactory("vc-cs-");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const STOPWORDS = new Set(("that this with have from they what when your just like will there their about would could were been then than them into also some only more very much good yeah because https " +
    "para como mais isso esse essa está tava muito mesmo ainda quando porque pode fazer tudo nada aqui você vocês ele ela eles elas nós minha meu seu sua tem ter foi vai vou então agora sim não pra pro").split(" "));

interface Msg { id: string; author: { id: string; username: string; global_name?: string; globalName?: string; bot?: boolean; }; content: string; timestamp: string | Date; attachments?: unknown[]; }

async function collect(channelId: string, pages: number): Promise<Msg[]> {
    const byId = new Map<string, Msg>();
    for (const m of ((MessageStore.getMessages(channelId) as any)?._array ?? []) as Msg[]) byId.set(m.id, m);
    let before: string | undefined = [...byId.keys()].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1))[0];

    for (let i = 0; i < pages; i++) {
        const res = await RestAPI.get({ url: `/channels/${channelId}/messages`, query: { limit: 100, ...(before ? { before } : {}) } }).catch(() => null);
        const batch: Msg[] = res?.body ?? [];
        if (!batch.length) break;
        for (const m of batch) byId.set(m.id, m);
        before = batch[batch.length - 1].id;
        if (batch.length < 100) break;
        await new Promise(r => setTimeout(r, 400));
    }
    return [...byId.values()];
}

function analyse(msgs: Msg[]) {
    const authors = new Map<string, number>();
    const hours = Array<number>(24).fill(0);
    const days = Array<number>(7).fill(0);
    const words = new Map<string, number>();
    const emojis = new Map<string, number>();
    let attachments = 0, links = 0, first = Infinity, last = 0;

    for (const m of msgs) {
        const t = new Date(m.timestamp);
        first = Math.min(first, +t);
        last = Math.max(last, +t);
        hours[t.getHours()]++;
        days[t.getDay()]++;
        const name = m.author.global_name ?? m.author.globalName ?? m.author.username;
        authors.set(name, (authors.get(name) ?? 0) + 1);
        attachments += m.attachments?.length ?? 0;
        links += (m.content.match(/https?:\/\/\S+/g) ?? []).length;

        for (const e of m.content.match(/<a?:\w+:\d+>|\p{Extended_Pictographic}/gu) ?? []) {
            const key = e.startsWith("<") ? `:${e.split(":")[1]}:` : e;
            emojis.set(key, (emojis.get(key) ?? 0) + 1);
        }
        const text = m.content.replace(/https?:\/\/\S+|<[^>]+>/g, " ").toLowerCase();
        for (const w of text.match(/[\p{L}]{4,}/gu) ?? [])
            if (!STOPWORDS.has(w)) words.set(w, (words.get(w) ?? 0) + 1);
    }

    const top = (m: Map<string, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
    return { total: msgs.length, people: authors.size, authors: top(authors, 10), hours, days, words: top(words, 20), emojis: top(emojis, 12), attachments, links, first, last };
}

function Bars({ values, labels, className }: { values: number[]; labels: string[]; className?: string; }) {
    const max = Math.max(1, ...values);
    return (
        <div className={cl("chart") + (className ? " " + className : "")}>
            {values.map((v, i) => (
                <div key={i} className={cl("col")} title={`${labels[i]}: ${v} messages`}>
                    <div className={cl("bar")} style={{ height: `${(v / max) * 100}%` }} />
                    <span className={cl("day")}>{labels[i]}</span>
                </div>
            ))}
        </div>
    );
}

function StatsModal({ modalProps, channel }: { modalProps: RenderModalProps; channel: Channel; }) {
    const [stats, , pending] = useAwaiter(async () => analyse(await collect(channel.id, Math.min(20, Math.max(0, settings.store.pages)))), { fallbackValue: null, deps: [channel.id] });
    const name = channel.name ? `#${channel.name}` : "this chat";

    return (
        <Modal {...modalProps} size="md" title={`Stats for ${name}`}
            subtitle={stats ? `Last ${stats.total} messages, ${stats.total ? `from ${new Date(stats.first).toLocaleDateString()} to ${new Date(stats.last).toLocaleDateString()}` : ""}` : "Reading messages..."}
            actions={[{ text: "Close", variant: "primary", onClick: modalProps.onClose }]}>
            <div className={cl("content")}>
                {pending && <p className={cl("note")}>Loading up to {settings.store.pages * 100} messages...</p>}
                {stats && stats.total === 0 && <p className={cl("note")}>No messages found.</p>}
                {stats && stats.total > 0 && <>
                    <div className={cl("stats")}>
                        {([["Messages", stats.total], ["People", stats.people], ["Files", stats.attachments], ["Links", stats.links]] as const).map(([label, v]) => (
                            <div key={label} className={cl("stat")}>
                                <span className={cl("stat-value")}>{v}</span>
                                <span className={cl("stat-label")}>{label}</span>
                            </div>
                        ))}
                    </div>
                    <section className={cl("section")}>
                        <h3 className={cl("title")}>Who talks the most</h3>
                        {stats.authors.map(([n, c]) => (
                            <div key={n} className={cl("row")}>
                                <span className={cl("name")}>{n}</span>
                                <div className={cl("track")}><div className={cl("fill")} style={{ width: `${(c / stats.authors[0][1]) * 100}%` }} /></div>
                                <span className={cl("value")}>{c} ({Math.round((c / stats.total) * 100)}%)</span>
                            </div>
                        ))}
                    </section>
                    <section className={cl("section")}>
                        <h3 className={cl("title")}>Busiest hours</h3>
                        <Bars className={cl("hours")} values={stats.hours} labels={stats.hours.map((_, h) => String(h))} />
                    </section>
                    <section className={cl("section")}>
                        <h3 className={cl("title")}>Busiest days</h3>
                        <Bars className={cl("hours")} values={stats.days} labels={DAYS} />
                    </section>
                    {stats.words.length > 0 && <section className={cl("section")}>
                        <h3 className={cl("title")}>Most used words</h3>
                        <div className={cl("chips")}>{stats.words.map(([w, c]) => <span key={w} className={cl("chip")}>{w}<b>{c}</b></span>)}</div>
                    </section>}
                    {stats.emojis.length > 0 && <section className={cl("section")}>
                        <h3 className={cl("title")}>Most used emojis</h3>
                        <div className={cl("chips")}>{stats.emojis.map(([e, c]) => <span key={e} className={cl("chip")}>{e}<b>{c}</b></span>)}</div>
                    </section>}
                </>}
            </div>
        </Modal>
    );
}

export const openStats = (channel: Channel) => openModal(props => <StatsModal modalProps={props} channel={channel} />);

const channelMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!channel || [2, 4, 13].includes(channel.type)) return; // voice, category, stage
    children.push(<Menu.MenuItem id="vc-cs-item" label="Channel Stats" action={() => openStats(channel)} />);
};

const settings = definePluginSettings({
    pages: {
        type: OptionType.NUMBER,
        description: "How many extra pages of 100 messages to load (0-20). More = slower but more accurate.",
        default: 5
    }
});

export default definePlugin({
    name: "ChannelStats",
    description: "Statistics for any channel or DM: who talks the most, busiest hours and days, most used words and emojis. Right-click a channel or use /channelstats.",
    tags: ["Utility", "Chat"],
    authors: [AUTHOR],
    searchTerms: ["stats", "statistics", "channel", "messages", "activity", "words"],
    settings,

    contextMenus: { "channel-context": channelMenu, "thread-context": channelMenu, "gdm-context": channelMenu, "user-context": (children, { channel }: { channel?: Channel; }) => channel && channelMenu(children, { channel }) },
    commands: [{
        name: "channelstats",
        description: "Show statistics for this channel",
        execute: () => {
            const channel = ChannelStore.getChannel(SelectedChannelStore.getChannelId());
            if (channel) openStats(channel);
        }
    }]
});
