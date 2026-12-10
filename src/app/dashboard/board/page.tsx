import { Megaphone, Pin } from "lucide-react";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Modal } from "@/components/modal";
import { PageHead } from "@/components/page-head";
import { requireIdentity } from "@/lib/auth";
import { householdMembers } from "@/lib/dashboard-data";
import { zoneFormats } from "@/lib/format";
import { getMembership } from "@/lib/households";
import { manageNotice, postNotice, votePoll } from "./actions";

export const metadata = { title: "Notice board" };

export default async function Board() {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const home = membership.household_id;
  const isAdmin = membership.role === "admin";
  const fmt = zoneFormats(membership.time_zone);
  const [people, notices, options, votes] = await Promise.all([
    householdMembers(client, home),
    client.from("notices").select("id,author_id,kind,body,pinned,closed_at,created_at").eq("household_id", home)
      .order("pinned", { ascending: false }).order("created_at", { ascending: false }).limit(60),
    client.from("poll_options").select("id,notice_id,label,position").eq("household_id", home).order("position"),
    client.from("poll_votes").select("notice_id,voter_id,option_id").eq("household_id", home),
  ]);
  if (notices.error || options.error || votes.error) throw new Error("Could not load the notice board.");
  const name = (id: string) => people.find((person) => person.id === id)?.name ?? "Former roommate";

  return (
    <>
      <PageHead title="Notice board" sub="Announcements and quick polls for the flat">
        <Modal label="Post" title="Post to the board" kind="primary" icon={<Megaphone size={18} aria-hidden="true" />}>
          <ActionForm action={postNotice.bind(null, home)} label="Post">
            <fieldset className="fieldset">
              <legend>What are you posting?</legend>
              <label className="check"><input type="radio" name="kind" value="note" defaultChecked /> A note for everyone</label>
              <label className="check"><input type="radio" name="kind" value="poll" /> A poll with options</label>
            </fieldset>
            <label className="field">Message or question
              <textarea name="body" required minLength={2} maxLength={500} rows={3} placeholder="Landlord is visiting Friday at 5pm  ·  Which wifi plan should we take?" />
            </label>
            <fieldset className="fieldset">
              <legend>Poll options (polls only, two to six)</legend>
              {[1, 2, 3, 4].map((n) => <input key={n} name="option" maxLength={80} aria-label={`Option ${n}`} placeholder={`Option ${n}`} />)}
              <p className="hint">Leave extra options blank.</p>
            </fieldset>
            {isAdmin && <label className="check"><input type="checkbox" name="pin" /> Pin to the top</label>}
          </ActionForm>
        </Modal>
      </PageHead>
      <div className="stack">
        {notices.data.length === 0 && <p className="panel empty">Nothing here yet. Post a note or start a poll, like “Who is cooking this weekend?”</p>}
        {notices.data.map((notice) => {
          const choices = options.data.filter((option) => option.notice_id === notice.id);
          const cast = votes.data.filter((vote) => vote.notice_id === notice.id);
          const mine = cast.find((vote) => vote.voter_id === userId)?.option_id;
          const closed = Boolean(notice.closed_at);
          const canManage = isAdmin || notice.author_id === userId;
          return (
            <article className="panel" key={notice.id} id={`notice-${notice.id}`}>
              <p className="row-meta flex items-center gap-1">
                {notice.pinned && <Pin size={14} aria-label="Pinned" />}
                {name(notice.author_id)} · <time dateTime={notice.created_at}>{fmt.long.format(new Date(notice.created_at))}</time>{closed ? " · Closed" : ""}
              </p>
              <p className="mt-1 whitespace-pre-wrap font-semibold">{notice.body}</p>
              {notice.kind === "poll" && (
                <div className="mt-3 grid gap-2">
                  {choices.map((option) => {
                    const count = cast.filter((vote) => vote.option_id === option.id).length;
                    const label = `${option.label} · ${count} vote${count === 1 ? "" : "s"}${mine === option.id ? " · your vote" : ""}`;
                    return closed ? <p key={option.id} className="row-meta">{label}</p> : (
                      <ActionForm key={option.id} action={votePoll.bind(null, home, notice.id, option.id)} label={label} secondary={mine !== option.id} small toast>{null}</ActionForm>
                    );
                  })}
                  <p className="hint">{cast.length} of {people.filter((person) => person.active).length} roommates have voted.</p>
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {isAdmin && <ActionForm action={manageNotice.bind(null, home, notice.id, notice.pinned ? "unpin" : "pin")} label={notice.pinned ? "Unpin" : "Pin"} secondary small toast>{null}</ActionForm>}
                {canManage && notice.kind === "poll" && !closed && <ActionForm action={manageNotice.bind(null, home, notice.id, "close")} label="Close poll" secondary small toast>{null}</ActionForm>}
                {canManage && <ActionForm action={manageNotice.bind(null, home, notice.id, "delete")} label="Delete" danger small toast>{null}</ActionForm>}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
