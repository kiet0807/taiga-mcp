import { createHash } from 'node:crypto';
import type { TaigaConfig } from '../config.js';
import { fold, progress } from '../format.js';
import { TaigaError, TaigaHttp, type Query } from './http.js';
import { extension, type FileContent } from './files.js';
import { readSafely, weigh } from './read-safely.js';
import type {
  Activity,
  ActivityListing,
  Attachment,
  Change,
  Comment,
  EpicSummary,
  IssueSummary,
  ItemDetail,
  ItemKind,
  Listing,
  Member,
  Named,
  Project,
  ProjectOverview,
  ProjectSummary,
  RawAttachment,
  RawCustomValues,
  RawEpic,
  RawHistoryEntry,
  RawIssue,
  RawProject,
  RawProjectDetail,
  RawResolved,
  RawSearch,
  RawSprint,
  RawSprintStats,
  RawStory,
  RawTag,
  RawTask,
  RawTimelineEvent,
  RawUser,
  RawWikiLink,
  RawWikiPage,
  SprintDetail,
  SprintSummary,
  StorySummary,
  TaskSummary,
  WikiPage,
  WikiPageSummary,
  WriteResult,
} from './types.js';

export { TaigaError } from './http.js';

/** Which part of a long list: `limit` items a page, pages counted from 1. */
export interface Paging {
  readonly limit: number;
  readonly page?: number | undefined;
}

/** Filters arrive straight from tool arguments, where "not given" is `undefined`. */
interface ListFilters extends Paging {
  /** A status name, e.g. "In progress". */
  readonly status?: string | undefined;
  /** `false`: only items whose status is open. `true`: only closed ones. */
  readonly closed?: boolean | undefined;
  readonly assignedToMe?: boolean | undefined;
  /** A member's full name, part of it, or username; or "unassigned". */
  readonly assignedTo?: string | undefined;
  /** Words to find in the title, description and tags. */
  readonly search?: string | undefined;
  /** Only items that carry this tag. */
  readonly tag?: string | undefined;
  /** Days as YYYY-MM-DD, both included, in UTC. */
  readonly createdFrom?: string | undefined;
  readonly createdTo?: string | undefined;
  /** When the item was closed. Epics have no such date. */
  readonly finishedFrom?: string | undefined;
  readonly finishedTo?: string | undefined;
}

export interface StoryFilters extends ListFilters {
  /** A sprint name, `current`, or `backlog`. */
  readonly sprint?: string | undefined;
  /** Reference number of an epic: only the stories under it. */
  readonly epic?: number | undefined;
}

export interface IssueFilters extends ListFilters {
  /** An issue type name, e.g. "Bug". */
  readonly type?: string | undefined;
  readonly severity?: string | undefined;
  readonly priority?: string | undefined;
}

export interface TaskFilters extends ListFilters {
  /** A sprint name or `current`. */
  readonly sprint?: string | undefined;
  /** Reference number of a user story: only its tasks. */
  readonly story?: number | undefined;
}

/** The kinds of item the server can create. Epics are planned in Taiga itself. */
export type NewItemKind = 'story' | 'task' | 'issue';

/** A new item, straight from the tool's arguments. Names are resolved before anything is sent. */
export interface NewItem {
  readonly kind: NewItemKind;
  readonly subject: string;
  readonly description?: string | undefined;
  /** A status name; Taiga's default status when left out. */
  readonly status?: string | undefined;
  /** A member's name or username, or "me". */
  readonly assignedTo?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  /** A sprint name, "current", or "backlog" (no sprint). */
  readonly sprint?: string | undefined;
  /** For a task: the reference number of its user story. The task joins the story's sprint. */
  readonly story?: number | undefined;
  /** For a user story: the reference number of an epic to add it to. */
  readonly epic?: number | undefined;
  /** YYYY-MM-DD. */
  readonly dueDate?: string | undefined;
  /** For an issue: names as the project defines them. */
  readonly type?: string | undefined;
  readonly severity?: string | undefined;
  readonly priority?: string | undefined;
}

/** A change to an item. Only the fields given are touched. */
export interface ItemChange {
  /** The version the change is based on, as get_item showed it. The current one when left out. */
  readonly version?: number | undefined;
  readonly subject?: string | undefined;
  /** The whole new description: it replaces the old one. */
  readonly description?: string | undefined;
  /** Changes to parts of the description, applied one after the other. */
  readonly descriptionEdits?: readonly { readonly find: string; readonly replace: string }[] | undefined;
  /** Said on purpose: the new description replaces one too long to be seen in one answer. */
  readonly replaceLongDescription?: boolean | undefined;
  readonly status?: string | undefined;
  /** A member's name or username, "me", or "unassigned". */
  readonly assignedTo?: string | undefined;
  /** A sprint name, "current", or "backlog" (no sprint). */
  readonly sprint?: string | undefined;
  readonly addTags?: readonly string[] | undefined;
  readonly removeTags?: readonly string[] | undefined;
  /** YYYY-MM-DD, or null to clear it. */
  readonly dueDate?: string | null | undefined;
  readonly blocked?: boolean | undefined;
  /** Why the item is blocked. */
  readonly blockedNote?: string | undefined;
  readonly type?: string | undefined;
  readonly severity?: string | undefined;
  readonly priority?: string | undefined;
}

/** Where each kind of item lives in Taiga's API, and what Taiga calls it elsewhere. */
const API = {
  story: {
    list: '/userstories',
    history: 'userstory',
    label: 'user story',
    resolved: 'us',
    finished: 'finish_date',
  },
  issue: { list: '/issues', history: 'issue', label: 'issue', resolved: 'issue', finished: 'finished_date' },
  epic: { list: '/epics', history: 'epic', label: 'epic', resolved: 'epic', finished: undefined },
  task: { list: '/tasks', history: 'task', label: 'task', resolved: 'task', finished: 'finished_date' },
} as const satisfies Record<
  ItemKind,
  {
    readonly list: string;
    readonly history: string;
    readonly label: string;
    /** The key of `/resolver`'s answer. */
    readonly resolved: keyof RawResolved;
    /** The field that holds when an item was closed. */
    readonly finished: string | undefined;
  }
>;
const KINDS = Object.keys(API) as ItemKind[];

/** What `assigned_to` may say for "assigned to nobody". */
const UNASSIGNED = new Set(['unassigned', 'nobody', 'no one', 'none']);
/** What `assigned_to` may say for the signed-in user. */
const ME = new Set(['me', 'myself']);
/** A comment shown back in the answer is cut to this many characters. */
const COMMENT_ECHO = 300;
/** An error that lists every member is no help in a project of hundreds. */
const MEMBERS_LISTED = 40;

/** Statuses and sprints change rarely; one question to the model often needs the project several times. */
const PROJECT_CACHE_MS = 60_000;
const COMMENTS_SHOWN = 5;
const CHANGES_SHOWN = 20;
/** Activity is read 100 events at a time, newest first, and at most this many times per question. */
const ACTIVITY_BATCH = 100;
const ACTIVITY_BATCHES = 10;
/** The largest file read; a hosted server must also fit the answer in its response. */
export const FILE_MAX_BYTES = 10 * 1024 * 1024;
/** Images go to the model as they are, base64 in the answer, so they are held to less. */
export const IMAGE_MAX_BYTES = 3 * 1024 * 1024;
/** Fields of a history entry that say nothing a reader wants: positions on a board, and what the status already tells. */
const SILENT_CHANGES = new Set([
  'is_closed',
  'finish_date',
  'finished_date',
  'description_html',
  'blocked_note_html',
]);

const optional = <T, R>(value: T | undefined, use: (value: T) => R): R | undefined =>
  value === undefined ? undefined : use(value);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const article = (label: string) => (/^[aei]/.test(label) ? `an ${label}` : `a ${label}`);
const day = (timestamp: string | undefined) => timestamp?.slice(0, 10);

/** Today as YYYY-MM-DD in the machine's own time zone, which is how sprint dates are meant. */
function localDay(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/**
 * Files already read, so that reading a large file a part at a time downloads and parses it once.
 * The key is the Taiga it came from, the checksum of its content and its kind. The checksum is the
 * one computed here, never the one Taiga claims, and the Taiga is part of the key, so a server
 * someone set up themselves can neither plant a file for the users of another nor ask for theirs.
 */
class FileCache {
  readonly #entries = new Map<string, { at: number; size: number; content: FileContent }>();
  #size = 0;
  constructor(
    readonly ttlMs: number,
    readonly maxBytes: number,
  ) {}

  get(key: string, now: number): FileContent | undefined {
    const entry = this.#entries.get(key);
    if (entry === undefined) return undefined;
    if (now - entry.at > this.ttlMs) {
      this.#drop(key);
      return undefined;
    }
    return entry.content;
  }

  set(key: string, content: FileContent, size: number, now: number): void {
    if (size > this.maxBytes) return;
    this.#drop(key);
    this.#entries.set(key, { at: now, size, content });
    this.#size += size;
    // A Map keeps insertion order: the first entries are the oldest.
    for (const old of this.#entries.keys()) {
      if (this.#size <= this.maxBytes) break;
      this.#drop(old);
    }
  }

  clear(): void {
    this.#entries.clear();
    this.#size = 0;
  }

  #drop(key: string): void {
    const entry = this.#entries.get(key);
    if (entry === undefined) return;
    this.#size -= entry.size;
    this.#entries.delete(key);
  }
}

const fileCache = new FileCache(10 * 60_000, 64 * 1024 * 1024);

/** For tests: forget every file read so far. */
export function forgetFiles(): void {
  fileCache.clear();
}

/** How much of a description one answer of get_item shows; the rest is read a part at a time. */
export const DESCRIPTION_SHOWN = 4000;

/**
 * The description after a change. Whoever sends a whole new text has to have seen the whole old
 * one, or the part they did not see is lost: a text longer than one answer shows is only replaced
 * when that is said in so many words.
 */
function newDescription(before: string, change: ItemChange): string {
  if (change.description !== undefined) {
    if (change.descriptionEdits !== undefined) {
      throw new TaigaError('Pass either `description` or `description_edits`, not both.');
    }
    if (before.length > DESCRIPTION_SHOWN && change.replaceLongDescription !== true) {
      throw new TaigaError(
        `Nothing was changed: the description has ${before.length} characters and get_item shows the first ${DESCRIPTION_SHOWN}, ` +
          'so replacing it could lose the rest. Use `description_edits` to change a part of it. To rewrite all of it, first read ' +
          'it to the end (get_item with `description_from`), then call again with `replace_long_description`: true.',
      );
    }
    return change.description;
  }
  let text = before.replace(/\r\n?/g, '\n');
  for (const { find: wanted, replace } of change.descriptionEdits ?? []) {
    const at = text.indexOf(wanted);
    const quoted = `"${wanted.length > 80 ? `${wanted.slice(0, 80)}…` : wanted}"`;
    if (at === -1) {
      throw new TaigaError(
        `Nothing was changed: the description does not contain ${quoted}. Copy the text exactly as get_item shows it.`,
      );
    }
    if (text.includes(wanted, at + 1)) {
      throw new TaigaError(
        `Nothing was changed: ${quoted} is in the description more than once. Include more of the text around it.`,
      );
    }
    text = text.slice(0, at) + replace + text.slice(at + wanted.length);
  }
  return text;
}

/**
 * What the tools ask Taiga, in the tools' own terms: project slugs, status names and reference
 * numbers go in, trimmed summaries come out. Ids never leave this class.
 */
export class TaigaClient {
  readonly #http: TaigaHttp;
  readonly #baseUrl: string;
  readonly #now: () => Date;
  readonly #projects = new Map<string, { at: number; project: Promise<Project> }>();
  #me: RawUser | undefined;

  constructor(config: TaigaConfig, fetchImpl: typeof fetch = fetch, now: () => Date = () => new Date()) {
    this.#http = new TaigaHttp(config, fetchImpl);
    this.#baseUrl = config.baseUrl;
    this.#now = now;
  }

  /** Whether this connection may create and change items. */
  get writable(): boolean {
    return this.#http.writable;
  }

  async currentUser(): Promise<RawUser> {
    this.#me ??= await this.#http.get<RawUser>('/users/me');
    return this.#me;
  }

  /** The projects the signed-in user is a member of, by name. */
  async listProjects(): Promise<ProjectSummary[]> {
    const me = await this.currentUser();
    const projects = await this.#http.get<RawProject[]>('/projects', { member: me.id }, { everything: true });
    return projects
      .map((project) => ({
        id: project.id,
        name: project.name,
        slug: project.slug,
        isPrivate: project.is_private ?? false,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Sprints, newest first. Open ones unless `closed` is true. */
  async listSprints(
    slug: string,
    options: Paging & { closed?: boolean | undefined },
  ): Promise<Listing<SprintSummary>> {
    const project = await this.#project(slug);
    const { items, total } = await this.#http.page<RawSprint>(
      '/milestones',
      { project: project.id, closed: options.closed ?? false },
      options.limit,
      options.page,
    );
    const today = localDay(this.#now());
    return { project: project.name, total, items: items.map((sprint) => toSprint(sprint, today)) };
  }

  /** User stories in board order. */
  async listUserStories(
    slug: string,
    filters: StoryFilters,
  ): Promise<Listing<StorySummary> & { sprint: string | undefined }> {
    const project = await this.#project(slug);
    const sprint =
      filters.sprint === undefined ? undefined : await this.#sprintFilter(project, filters.sprint, 'story');
    const epic =
      filters.epic === undefined
        ? undefined
        : await this.#idOf(project, filters.epic, 'epic', 'Call list_epics for the epic numbers.');
    const common = await this.#commonFilters(project, 'story', filters);
    const { items, total } = await this.#http.page<RawStory>(
      API.story.list,
      { ...common.query, ...sprint?.query, epic },
      filters.limit,
      filters.page,
    );
    return {
      project: project.name,
      assignee: common.assignee,
      sprint: sprint?.label,
      total,
      items: items.map((story) => ({
        ...toSummary(story),
        sprint: story.milestone_name ?? undefined,
        points: story.total_points ?? undefined,
        finished: day(story.finish_date ?? undefined),
      })),
    };
  }

  /** Issues, most recently created first. */
  async listIssues(slug: string, filters: IssueFilters): Promise<Listing<IssueSummary>> {
    const project = await this.#project(slug);
    const common = await this.#commonFilters(project, 'issue', filters);
    const query: Query = {
      ...common.query,
      type: optional(filters.type, (name) => find(project, project.issueTypes, name, 'issue type')),
      severity: optional(filters.severity, (name) => find(project, project.severities, name, 'severity')),
      priority: optional(filters.priority, (name) => find(project, project.priorities, name, 'priority')),
      order_by: '-created_date',
    };
    const { items, total } = await this.#http.page<RawIssue>(
      API.issue.list,
      query,
      filters.limit,
      filters.page,
    );
    return {
      project: project.name,
      assignee: common.assignee,
      total,
      items: items.map((issue) => ({
        ...toSummary(issue),
        ...issueNames(project, issue),
        finished: day(issue.finished_date ?? undefined),
      })),
    };
  }

  /** Epics in board order, each with how many of its stories are done. */
  async listEpics(slug: string, filters: ListFilters): Promise<Listing<EpicSummary>> {
    const project = await this.#project(slug);
    const common = await this.#commonFilters(project, 'epic', filters);
    const { items, total } = await this.#http.page<RawEpic>(
      API.epic.list,
      common.query,
      filters.limit,
      filters.page,
    );
    return {
      project: project.name,
      assignee: common.assignee,
      total,
      items: items.map((epic) => ({
        ...toSummary(epic),
        stories: epic.user_stories_counts?.total ?? 0,
        storiesDone: epic.user_stories_counts?.progress ?? 0,
      })),
    };
  }

  /** Tasks, the small pieces of work inside a user story. */
  async listTasks(
    slug: string,
    filters: TaskFilters,
  ): Promise<Listing<TaskSummary> & { sprint: string | undefined }> {
    const project = await this.#project(slug);
    const sprint =
      filters.sprint === undefined ? undefined : await this.#sprintFilter(project, filters.sprint, 'task');
    const story =
      filters.story === undefined
        ? undefined
        : await this.#idOf(project, filters.story, 'story', 'Call list_user_stories for the story numbers.');
    const common = await this.#commonFilters(project, 'task', filters);
    const { items, total } = await this.#http.page<RawTask>(
      API.task.list,
      { ...common.query, ...sprint?.query, user_story: story },
      filters.limit,
      filters.page,
    );
    return {
      project: project.name,
      assignee: common.assignee,
      sprint: sprint?.label,
      total,
      items: items.map((task) => toTask(project, task)),
    };
  }

  /**
   * One story, issue, epic or task by its reference number. Taiga numbers all four from one
   * sequence per project, so the number alone says which kind it is.
   */
  async getItem(
    slug: string,
    ref: number,
    options: {
      /** How many of the latest comments to read. 0 for none. */
      comments?: number | undefined;
      /** Also read who changed what: status, assignee, sprint… */
      changes?: boolean | undefined;
      /** Which page of the history, 20 entries a page, newest first. */
      changesPage?: number | undefined;
    } = {},
  ): Promise<ItemDetail> {
    const project = await this.#project(slug);
    const { kind, id } = await this.#resolve(project, ref);
    if (kind === undefined) {
      throw new TaigaError(
        `Project "${project.name}" has no item #${ref}. Use a list tool to find the reference number.`,
        404,
      );
    }
    const api = API[kind];
    const fields = project.customFields[kind];
    const commentsWanted = options.comments ?? COMMENTS_SHOWN;
    const changesPage = options.changesPage ?? 1;
    const historyPath = `/history/${api.history}/${id}`;

    const [item, custom, history, activity, tasks, attachments] = await Promise.all([
      this.#http.get<RawStory & RawIssue & RawEpic & RawTask>(`${api.list}/${id}`),
      // Most projects define no custom fields: skip the request then.
      fields.length === 0
        ? undefined
        : this.#http.get<RawCustomValues>(`${api.list}/custom-attributes-values/${id}`),
      // A deleted comment stays in the history, so ask for a few more than are shown.
      commentsWanted === 0
        ? undefined
        : this.#http.page<RawHistoryEntry>(historyPath, { type: 'comment' }, commentsWanted * 2),
      options.changes || options.changesPage !== undefined
        ? this.#http
            .page<RawHistoryEntry>(historyPath, { type: 'activity' }, CHANGES_SHOWN, changesPage)
            .catch((error: unknown) => {
              if (changesPage > 1 && error instanceof TaigaError && error.status === 404) {
                throw new TaigaError(
                  `The history of #${ref} has no page ${changesPage}. Call with \`changes_page\`: 1 to see how many pages there are.`,
                  404,
                );
              }
              throw error;
            })
        : undefined,
      kind === 'story'
        ? this.#http.get<RawTask[]>(
            API.task.list,
            { project: project.id, user_story: id },
            { everything: true },
          )
        : undefined,
      this.#attachments(api.list, project, id as number),
    ]);

    const deleted = history?.items.filter((entry) => entry.delete_comment_date).length ?? 0;
    const comments: Comment[] | undefined = history?.items
      .filter((entry) => entry.comment && !entry.delete_comment_date)
      .slice(0, commentsWanted)
      .map((entry) => ({
        author: authorOf(entry),
        date: day(entry.created_at) ?? '',
        text: entry.comment ?? '',
      }));
    const changes: Change[] | undefined = activity?.items.flatMap((entry) => {
      const what = describeChange(entry.values_diff ?? {});
      return what === undefined ? [] : [{ author: authorOf(entry), date: day(entry.created_at) ?? '', what }];
    });

    return {
      ...toSummary(item),
      kind,
      project: project.name,
      description: item.description?.trim() ?? '',
      createdBy: item.owner_extra_info?.full_name_display,
      created: day(item.created_date),
      modified: day(item.modified_date),
      blockedNote: item.is_blocked ? item.blocked_note?.trim() || 'no reason given' : undefined,
      tags: (item.tags ?? []).map(tagName),
      facts: factsOf(kind, project, item),
      customFields: fields.flatMap((field) => {
        const value = custom?.attributes_values?.[String(field.id)];
        return value === undefined || value === null || value === ''
          ? []
          : [[field.name, String(value)] as const];
      }),
      comments,
      totalComments: Math.max((history?.total ?? 0) - deleted, comments?.length ?? 0),
      tasks: tasks?.map((task) => toTask(project, task)),
      attachments,
      changes,
      totalChanges: Math.max(activity?.total ?? 0, changes?.length ?? 0),
      changesPage,
      changesPages: Math.max(1, Math.ceil((activity?.total ?? 0) / CHANGES_SHOWN)),
      version: item.version,
    };
  }

  /**
   * The text or image of one file attached to an item. `file` is its number in the item's list
   * of files, or its name (or a part of it that fits one file only).
   */
  async getAttachment(
    slug: string,
    ref: number,
    file: string,
  ): Promise<{ item: string; file: Attachment; content: FileContent }> {
    const project = await this.#project(slug);
    const { kind, id } = await this.#resolve(project, ref);
    if (kind === undefined || id === undefined) {
      throw new TaigaError(`Project "${project.name}" has no item #${ref}.`, 404);
    }
    const files = await this.#attachments(API[kind].list, project, id);
    const label = `${API[kind].label} #${ref}`;
    if (files.length === 0) throw new TaigaError(`${capital(label)} has no attached files.`, 404);

    const wanted = file.trim();
    const byNumber = /^#?\d+$/.test(wanted) ? files[Number(wanted.replace('#', '')) - 1] : undefined;
    const exact = files.filter((f) => same(f.name, wanted));
    const partial = files.filter((f) => f.name.toLowerCase().includes(wanted.toLowerCase()));
    const found = byNumber ?? (exact.length === 1 ? exact[0] : partial.length === 1 ? partial[0] : undefined);
    if (found === undefined) {
      const list = files.map((f) => `${f.number}. ${f.name}`).join(', ');
      throw new TaigaError(
        partial.length > 1
          ? `"${file}" fits several files of ${label}: ${list}. Pass the number.`
          : `${capital(label)} has no file "${file}". Its files: ${list}.`,
        404,
      );
    }
    if (found.url === undefined) throw new TaigaError(`Taiga gave no address for "${found.name}".`);

    const now = this.#now().getTime();
    const cacheKey = (sha1: string) => `${this.#baseUrl}|${sha1.toLowerCase()}|${extension(found.name)}`;
    const cached = found.sha1 === undefined ? undefined : fileCache.get(cacheKey(found.sha1), now);
    if (cached !== undefined)
      return { item: `${capital(label)} of ${project.name}`, file: found, content: cached };

    const { bytes, type } = await this.#http.download(found.url, FILE_MAX_BYTES);
    let content = await readSafely(found.name, bytes, type);
    if (content.kind === 'image' && bytes.byteLength > IMAGE_MAX_BYTES) {
      content = {
        kind: 'unreadable',
        reason: `The image is ${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB; images are passed on up to ${IMAGE_MAX_BYTES / (1024 * 1024)} MB. Open it in Taiga instead.`,
      };
    }
    // "Busy" is about this moment, not about the file, so nothing unreadable is remembered.
    if (content.kind !== 'unreadable') {
      const sha1 = createHash('sha1').update(bytes).digest('hex');
      fileCache.set(cacheKey(sha1), content, weigh(content), now);
    }
    return { item: `${capital(label)} of ${project.name}`, file: found, content };
  }

  /* ------------------------------- activity ------------------------------- */

  /**
   * What happened in a project, newest first: items created, changed, commented on, deleted.
   * Taiga can only list activity from the newest event backwards, so filters are applied while
   * reading, up to ACTIVITY_BATCHES batches; the answer says how far back it looked.
   */
  async listActivity(
    slug: string,
    filters: Paging & {
      byMe?: boolean | undefined;
      /** A member's name or username. */
      by?: string | undefined;
      /** Days as YYYY-MM-DD, both included, UTC. */
      from?: string | undefined;
      to?: string | undefined;
      kind?: ActivityKind | undefined;
      /** Only events with a comment. */
      commentsOnly?: boolean | undefined;
      /** Only events about this item. */
      ref?: number | undefined;
    },
  ): Promise<ActivityListing> {
    const project = await this.#project(slug);
    if (filters.byMe && filters.by !== undefined) {
      throw new TaigaError('Pass either `by_me` or `by`, not both.');
    }
    const who = filters.byMe
      ? { id: (await this.currentUser()).id, label: 'me' }
      : filters.by === undefined
        ? undefined
        : (({ id, name }) => ({ id, label: name }))(findMember(project, filters.by));
    // A person's own activity is a much shorter list to go through than the whole project's.
    const path = who === undefined ? `/timeline/project/${project.id}` : `/timeline/user/${who.id}`;
    const page = filters.page ?? 1;
    const skip = (page - 1) * filters.limit;
    const until = optional(filters.to, endOfDay);

    const matches: Activity[] = [];
    let newest: string | undefined;
    let oldest: string | undefined;
    let complete = false;
    reading: for (let batch = 1; batch <= ACTIVITY_BATCHES; batch++) {
      let events: RawTimelineEvent[];
      try {
        events = (await this.#http.page<RawTimelineEvent>(path, {}, ACTIVITY_BATCH, batch)).items;
      } catch (error) {
        // Past the last page: everything has been read.
        if (batch > 1 && error instanceof TaigaError && error.status === 404) {
          complete = true;
          break;
        }
        throw error;
      }
      for (const event of events) {
        newest ??= event.created;
        oldest = event.created;
        if (until !== undefined && event.created > until) continue;
        if (filters.from !== undefined && event.created < filters.from) {
          complete = true;
          break reading;
        }
        if (event.data?.project?.id !== undefined && event.data.project.id !== project.id) continue;
        const activity = describeEvent(event, filters);
        if (activity === undefined) continue;
        matches.push(activity);
        // One more than asked for says whether there are more.
        if (matches.length > skip + filters.limit) break reading;
      }
      if (events.length < ACTIVITY_BATCH) {
        complete = true;
        break;
      }
    }
    return {
      project: project.name,
      by: who?.label,
      items: matches.slice(skip, skip + filters.limit),
      first: skip + 1,
      more: matches.length > skip + filters.limit,
      checkedBackTo: complete || matches.length > skip + filters.limit ? undefined : day(oldest),
      logEndsOn: logEnd(newest, filters.from, this.#now()),
    };
  }

  /* -------------------------------- sprints -------------------------------- */

  /** One sprint in full: progress by stories, tasks and points, and the burndown. */
  async getSprint(slug: string, wanted: string): Promise<SprintDetail> {
    const project = await this.#project(slug);
    const sprint = await this.#findSprint(project, wanted);
    const [detail, stats] = await Promise.all([
      this.#http.get<RawSprint>(`/milestones/${sprint.id}`),
      this.#http.get<RawSprintStats>(`/milestones/${sprint.id}/stats`),
    ]);
    const today = localDay(this.#now());
    const summary = toSprint(detail, today);
    const sum = (value: RawSprintStats['total_points']) =>
      typeof value === 'number'
        ? value
        : Object.values(value ?? {}).reduce<number>((a, b) => a + (b ?? 0), 0);
    const done = stats.completed_points;
    const points = Math.max(sum(stats.total_points), summary.totalPoints);
    return {
      project: project.name,
      name: summary.name,
      start: summary.start,
      finish: summary.finish,
      closed: summary.closed,
      current: summary.current,
      stories: summary.stories,
      storiesDone: summary.storiesDone,
      tasks: stats.total_tasks ?? 0,
      tasksDone: stats.completed_tasks ?? 0,
      points,
      pointsDone: Math.max(
        typeof done === 'number' ? done : (done ?? []).reduce<number>((a, b) => a + (b ?? 0), 0),
        summary.closedPoints,
      ),
      iocaineDoses: stats.iocaine_doses ?? 0,
      burndown:
        points === 0
          ? []
          : (stats.days ?? [])
              .filter((d) => d.day <= today)
              .map((d) => ({
                day: d.day,
                open: round(d.open_points ?? 0),
                ideal: round(d.optimal_points ?? 0),
              })),
    };
  }

  /** A sprint by name, or the one running today. */
  async #findSprint(project: Project, wanted: string): Promise<{ id: number; name: string }> {
    const named = project.sprints.find((sprint) => same(sprint.name, wanted) || same(sprint.slug, wanted));
    if (named !== undefined) return named;
    if (!same(wanted, 'current')) {
      throw new TaigaError(
        `Project "${project.name}" has no sprint "${wanted}". Pass a sprint name from list_sprints, or "current".`,
      );
    }
    return this.#currentSprint(project);
  }

  /** The files attached to an item. An item the user may read but whose files they may not is shown without them. */
  async #attachments(list: string, project: Project, id: number): Promise<Attachment[]> {
    const raw = await this.#http
      .get<RawAttachment[]>(
        `${list}/attachments`,
        { project: project.id, object_id: id },
        { everything: true },
      )
      .catch((error: unknown) => {
        if (error instanceof TaigaError && (error.status === 403 || error.status === 404)) return [];
        throw error;
      });
    return raw
      .filter((file) => !file.is_deprecated)
      .map((file, i) => ({
        number: i + 1,
        name: file.name,
        size: file.size ?? undefined,
        url: file.url ?? undefined,
        note: file.description?.trim() || undefined,
        sha1: file.sha1 || undefined,
      }));
  }

  /* -------------------------------- project -------------------------------- */

  /** The people of a project and the names its items use: statuses, severities, tags… */
  async getProject(slug: string): Promise<ProjectOverview> {
    const project = await this.#project(slug);
    const { sprints, customFields } = project;
    return {
      name: project.name,
      slug: project.slug,
      description: project.description,
      isPrivate: project.isPrivate,
      modules: project.modules,
      members: project.members,
      statuses: project.statuses,
      severities: project.severities,
      priorities: project.priorities,
      issueTypes: project.issueTypes,
      tags: project.tags,
      customFields: {
        story: customFields.story.map((field) => field.name),
        issue: customFields.issue.map((field) => field.name),
        epic: customFields.epic.map((field) => field.name),
        task: customFields.task.map((field) => field.name),
      },
      openSprints: sprints.filter((sprint) => !sprint.closed).length,
      closedSprints: sprints.filter((sprint) => sprint.closed).length,
    };
  }

  /* ---------------------------------- wiki ---------------------------------- */

  /** The wiki pages of a project, most recently changed first. */
  async listWikiPages(slug: string, paging: Paging): Promise<Listing<WikiPageSummary>> {
    const project = await this.#project(slug);
    const [pages, links] = await Promise.all([
      this.#http.page<RawWikiPage>(
        '/wiki',
        { project: project.id, order_by: '-modified_date' },
        paging.limit,
        paging.page,
      ),
      this.#wikiLinks(project),
    ]);
    return {
      project: project.name,
      total: pages.total,
      items: pages.items.map((page) => toWikiSummary(page, links)),
    };
  }

  /** One wiki page, by its slug or by its title in the wiki's menu. */
  async getWikiPage(slug: string, page: string): Promise<WikiPage> {
    const project = await this.#project(slug);
    const links = await this.#wikiLinks(project);
    const wanted = links.find((link) => same(link.title, page))?.href ?? page.trim().toLowerCase();
    const raw = await this.#http
      .get<RawWikiPage>('/wiki/by_slug', { project: project.id, slug: wanted })
      .catch((error: unknown) => {
        if (error instanceof TaigaError && error.status === 404) {
          throw new TaigaError(
            `Project "${project.name}" has no wiki page "${page}". Call list_wiki_pages to see the pages.`,
            404,
          );
        }
        throw error;
      });
    return {
      ...toWikiSummary(raw, links),
      project: project.name,
      content: raw.content?.trim() ?? '',
      created: day(raw.created_date),
      modifiedBy: project.members.find((member) => member.id === raw.last_modifier)?.name,
    };
  }

  /** The wiki pages whose text contains the words. */
  async searchWiki(slug: string, words: string): Promise<WikiPageSummary[]> {
    const project = await this.#project(slug);
    const [found, links] = await Promise.all([
      this.#http.get<RawSearch>('/search', { project: project.id, text: words.trim() }),
      this.#wikiLinks(project),
    ]);
    return (found.wikipages ?? []).map((page) => toWikiSummary(page, links));
  }

  #wikiLinks(project: Project): Promise<RawWikiLink[]> {
    return this.#http.get<RawWikiLink[]>('/wiki-links', { project: project.id }, { everything: true });
  }

  /* ------------------------------ projects ------------------------------ */

  /** The project behind a slug, remembered for a minute. */
  /* -------------------------------- writes -------------------------------- */

  /** Add a comment to a story, issue, epic or task. */
  async addComment(slug: string, ref: number, text: string): Promise<WriteResult> {
    const comment = text.trim();
    if (comment === '') throw new TaigaError('The comment is empty: pass the text to post.');
    const { project, kind, id, current } = await this.#current(slug, ref);
    // A comment changes no field, so the version read just now can never conflict.
    const updated = await this.#http.write<WrittenItem>('PATCH', `${API[kind].list}/${id}`, {
      comment,
      version: current.version,
    });
    return {
      ...this.#written(project, kind, updated),
      changed: [],
      facts: [['Comment', truncateText(comment, COMMENT_ECHO)]],
    };
  }

  /** Create a user story, task or issue. Every name is checked before anything is sent. */
  async createItem(slug: string, input: NewItem): Promise<WriteResult> {
    const project = await this.#project(slug);
    const { kind } = input;
    const subject = input.subject.trim();
    if (subject === '') throw new TaigaError('The title is empty: pass a `subject`.');
    const only = (given: unknown, field: string, kinds: string) => {
      if (given !== undefined) throw new TaigaError(`\`${field}\` is for ${kinds} only.`);
    };
    if (kind !== 'task') only(input.story, 'story', 'tasks');
    if (kind === 'task' && input.story === undefined && input.sprint === undefined) {
      // Taiga shows a task on the taskboard of a sprint or under its story; with neither, nobody sees it.
      throw new TaigaError(
        'A task needs a user story (`story`) or a sprint (`sprint`), or it appears on no board. ' +
          'For work that belongs to no story, create a user story or an issue instead.',
      );
    }
    if (kind !== 'story') only(input.epic, 'epic', 'user stories');
    if (kind !== 'issue') {
      only(input.type, 'type', 'issues');
      only(input.severity, 'severity', 'issues');
      only(input.priority, 'priority', 'issues');
    }

    const body: Record<string, unknown> = { project: project.id, subject };
    if (input.description?.trim()) body['description'] = input.description;
    if (input.status !== undefined) {
      body['status'] = find(project, project.statuses[kind], input.status, `${API[kind].label} status`);
    }
    if (input.assignedTo !== undefined)
      Object.assign(body, assignment(kind, await this.#person(project, input.assignedTo)));
    const tags = tagList(input.tags ?? []);
    if (tags.length > 0) body['tags'] = tags;
    if (input.dueDate !== undefined) body['due_date'] = input.dueDate;
    if (input.sprint !== undefined) body['milestone'] = (await this.#sprintFor(project, input.sprint)).id;
    if (input.story !== undefined) {
      const storyId = await this.#idOf(
        project,
        input.story,
        'story',
        'Pass the number of a user story as `story`.',
      );
      body['user_story'] = storyId;
      // A task lives on the taskboard of its story's sprint, unless told otherwise.
      if (input.sprint === undefined) {
        body['milestone'] =
          (await this.#http.get<RawStory>(`${API.story.list}/${storyId}`)).milestone ?? null;
      }
    }
    if (kind === 'issue') {
      if (input.type !== undefined)
        body['type'] = find(project, project.issueTypes, input.type, 'issue type');
      if (input.severity !== undefined)
        body['severity'] = find(project, project.severities, input.severity, 'severity');
      if (input.priority !== undefined)
        body['priority'] = find(project, project.priorities, input.priority, 'priority');
    }
    const epicId =
      input.epic === undefined
        ? undefined
        : await this.#idOf(project, input.epic, 'epic', 'Call list_epics for the epic numbers.');

    const created = await this.#http.write<WrittenItem>('POST', API[kind].list, body);
    const facts = factsOfNew(kind, project, created);
    if (epicId !== undefined) {
      try {
        await this.#http.write('POST', `/epics/${epicId}/related_userstories`, {
          epic: epicId,
          user_story: created.id,
        });
        facts.push(['Epic', `#${input.epic}`]);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new TaigaError(
          `User story #${created.ref} was created, but adding it to epic #${input.epic} failed (${reason}). ` +
            'Do not create the story again: tell the user, who can add it to the epic in Taiga.',
        );
      }
    }
    return { ...this.#written(project, kind, created), changed: [], facts };
  }

  /**
   * Change some fields of an item. Taiga refuses the change when someone else changed the same
   * fields after `version`; fields nobody else touched are merged.
   */
  async updateItem(slug: string, ref: number, change: ItemChange): Promise<WriteResult> {
    const { project, kind, id, current } = await this.#current(slug, ref);
    const label = API[kind].label;
    const body: Record<string, unknown> = {};
    const changed: [string, string, string][] = [];
    const set = (field: string, value: unknown, name: string, before: string, after: string) => {
      if (before === after) return;
      body[field] = value;
      changed.push([name, before, after]);
    };
    const notFor = (given: unknown, kinds: readonly ItemKind[], why: string) => {
      if (given !== undefined && kinds.includes(kind))
        throw new TaigaError(`#${ref} is ${article(label)}: ${why}`);
    };
    notFor(change.sprint, ['epic'], 'epics are not planned in sprints.');
    notFor(change.dueDate, ['epic'], 'Taiga keeps no due date for epics.');
    for (const field of ['type', 'severity', 'priority'] as const) {
      notFor(change[field], ['story', 'task', 'epic'], `only issues have a ${field}.`);
    }

    if (change.subject !== undefined) {
      const subject = change.subject.trim();
      if (subject === '') throw new TaigaError('The title cannot be empty.');
      set('subject', subject, 'Title', current.subject, subject);
    }
    if (change.description !== undefined || change.descriptionEdits !== undefined) {
      const before = current.description ?? '';
      const after = newDescription(before, change);
      if (before.trim() !== after.trim()) {
        body['description'] = after;
        changed.push(['Description', characters(before), characters(after)]);
      }
    }
    if (change.status !== undefined) {
      const statusId = find(project, project.statuses[kind], change.status, `${label} status`);
      const after = nameOf(project.statuses[kind], statusId) ?? change.status;
      set('status', statusId, 'Status', current.status_extra_info?.name ?? 'Unknown', after);
    }
    if (change.assignedTo !== undefined) {
      const who = await this.#person(project, change.assignedTo);
      const before = current.assigned_to_extra_info?.full_name_display ?? 'nobody';
      if (before !== who.name) {
        Object.assign(body, assignment(kind, who));
        changed.push(['Assigned to', before, who.name]);
      }
    }
    if (change.sprint !== undefined) {
      const sprint = await this.#sprintFor(project, change.sprint);
      const before =
        nameOf(project.sprints, current.milestone) ??
        (current.milestone ? 'another sprint' : 'none (backlog)');
      set('milestone', sprint.id, 'Sprint', before, sprint.name);
    }
    if (change.addTags !== undefined || change.removeTags !== undefined) {
      const before = (current.tags ?? []).map(tagName);
      const removed = new Set(tagList(change.removeTags ?? []));
      const after = tagList([
        ...before.filter((tag) => !removed.has(tag.toLowerCase())),
        ...(change.addTags ?? []),
      ]);
      const show = (tags: readonly string[]) => tags.join(', ') || 'none';
      set('tags', after, 'Tags', show(before), show(after));
    }
    if (change.dueDate !== undefined) {
      set(
        'due_date',
        change.dueDate,
        'Due',
        day(current.due_date ?? undefined) ?? 'none',
        change.dueDate ?? 'none',
      );
    }
    if (change.blocked !== undefined) {
      const yesNo = (value: boolean) => (value ? 'yes' : 'no');
      set('is_blocked', change.blocked, 'Blocked', yesNo(current.is_blocked ?? false), yesNo(change.blocked));
    }
    if (change.blockedNote !== undefined || change.blocked === false) {
      const note = change.blocked === false ? '' : (change.blockedNote ?? '').trim();
      set('blocked_note', note, 'Reason blocked', current.blocked_note?.trim() || 'none', note || 'none');
    }
    if (kind === 'issue') {
      const names = issueNames(project, current);
      if (change.type !== undefined) {
        const typeId = find(project, project.issueTypes, change.type, 'issue type');
        set('type', typeId, 'Type', names.type ?? 'none', nameOf(project.issueTypes, typeId) ?? change.type);
      }
      if (change.severity !== undefined) {
        const severityId = find(project, project.severities, change.severity, 'severity');
        set(
          'severity',
          severityId,
          'Severity',
          names.severity ?? 'none',
          nameOf(project.severities, severityId) ?? change.severity,
        );
      }
      if (change.priority !== undefined) {
        const priorityId = find(project, project.priorities, change.priority, 'priority');
        set(
          'priority',
          priorityId,
          'Priority',
          names.priority ?? 'none',
          nameOf(project.priorities, priorityId) ?? change.priority,
        );
      }
    }

    if (changed.length === 0) {
      return { ...this.#written(project, kind, current), changed: [], facts: [] };
    }
    const version = change.version ?? current.version;
    // Taiga answers a version from the future with the same field name as a conflict: tell them apart here.
    if (change.version !== undefined && current.version !== undefined && change.version > current.version) {
      throw new TaigaError(
        `#${ref} has no version ${change.version}: it is at version ${current.version}. Pass the version ` +
          'get_item showed, or leave `version` out.',
      );
    }
    let updated: WrittenItem;
    try {
      updated = await this.#http.write<WrittenItem>('PATCH', `${API[kind].list}/${id}`, { ...body, version });
    } catch (error) {
      if (error instanceof TaigaError && error.status === 400 && /version/i.test(error.message)) {
        throw new TaigaError(
          `Not changed: someone changed the same fields of #${ref} after version ${version} was read ` +
            `(it is now at version ${current.version ?? 'unknown'}). Read it again with get_item, check with ` +
            'the user that the change still makes sense, and retry with the new version.',
          409,
        );
      }
      throw error;
    }
    return { ...this.#written(project, kind, updated), changed, facts: [] };
  }

  /** The item behind a reference number, read in full just now. */
  async #current(
    slug: string,
    ref: number,
  ): Promise<{ project: Project; kind: ItemKind; id: number; current: WrittenItem }> {
    const project = await this.#project(slug);
    const { kind, id } = await this.#resolve(project, ref);
    if (kind === undefined || id === undefined) {
      throw new TaigaError(
        `Project "${project.name}" has no item #${ref}. Use a list tool to find the reference number.`,
        404,
      );
    }
    const current = await this.#http.get<WrittenItem>(`${API[kind].list}/${id}`);
    return { project, kind, id, current };
  }

  #written(project: Project, kind: ItemKind, item: WrittenItem) {
    return {
      kind,
      ref: item.ref,
      subject: item.subject,
      project: project.name,
      url: webAddress(this.#baseUrl, project.slug, kind, item.ref),
      version: item.version,
    };
  }

  /** Who `assigned_to` points at in a change: a member, the signed-in user, or nobody. */
  async #person(project: Project, wanted: string): Promise<{ id: number | null; name: string }> {
    const key = fold(wanted);
    if (UNASSIGNED.has(key)) return { id: null, name: 'nobody' };
    if (ME.has(key)) {
      const me = await this.currentUser();
      const member = project.members.find((m) => m.id === me.id);
      if (member === undefined) {
        throw new TaigaError(
          `The signed-in user is not a member of project "${project.name}", so cannot be assigned.`,
        );
      }
      return { id: member.id, name: member.name };
    }
    const member = findMember(project, wanted);
    return { id: member.id, name: member.name };
  }

  /** The sprint a change puts an item in: one by name, the running one, or none (the backlog). */
  async #sprintFor(project: Project, wanted: string): Promise<{ id: number | null; name: string }> {
    // A sprint that really is named "Backlog" or "Current" wins over the keyword.
    const named = project.sprints.find((sprint) => same(sprint.name, wanted) || same(sprint.slug, wanted));
    if (named !== undefined) return { id: named.id, name: named.name };
    if (same(wanted, 'backlog') || same(wanted, 'none')) return { id: null, name: 'none (backlog)' };
    if (same(wanted, 'current')) {
      const running = await this.#currentSprint(project);
      return { id: running.id, name: running.name };
    }
    const open = project.sprints.filter((sprint) => !sprint.closed).map((sprint) => `"${sprint.name}"`);
    throw new TaigaError(
      `Project "${project.name}" has no sprint "${wanted}". Open sprints: ${open.join(', ') || 'none'}. ` +
        'Or pass "current" for the running sprint, or "backlog" for none.',
    );
  }

  #project(slug: string): Promise<Project> {
    const key = slug.trim().toLowerCase();
    const cached = this.#projects.get(key);
    const now = this.#now().getTime();
    if (cached !== undefined && now - cached.at < PROJECT_CACHE_MS) return cached.project;

    const project = this.#http
      .get<RawProjectDetail>('/projects/by_slug', { slug: key })
      .then(toProject, (error: unknown) => {
        this.#projects.delete(key);
        if (error instanceof TaigaError && error.status === 404) {
          throw new TaigaError(
            `No project with slug "${slug}" that the signed-in user can read. Call list_projects to see the valid slugs.`,
            404,
          );
        }
        throw error;
      });
    this.#projects.set(key, { at: now, project });
    return project;
  }

  /* ------------------------------- filters ------------------------------- */

  /** The filters every kind of item has, as Taiga's query, and whose items they select in words. */
  async #commonFilters(
    project: Project,
    kind: ItemKind,
    filters: ListFilters,
  ): Promise<{ query: Query; assignee: string | undefined }> {
    const who = await this.#assignee(project, filters);
    const finished = API[kind].finished;
    if (finished === undefined && (filters.finishedFrom ?? filters.finishedTo) !== undefined) {
      throw new TaigaError(
        `Taiga keeps no finish date for ${API[kind].label}s. Filter them with \`closed\`.`,
      );
    }
    return {
      assignee: who?.label,
      query: {
        project: project.id,
        status: optional(filters.status, (name) =>
          find(project, project.statuses[kind], name, `${API[kind].label} status`),
        ),
        status__is_closed: filters.closed,
        assigned_to: who?.value,
        q: searchWords(filters.search),
        tags: filters.tag?.trim().toLowerCase() || undefined,
        created_date__gte: filters.createdFrom,
        created_date__lte: optional(filters.createdTo, endOfDay),
        ...(finished === undefined
          ? {}
          : {
              [`${finished}__gte`]: filters.finishedFrom,
              [`${finished}__lte`]: optional(filters.finishedTo, endOfDay),
            }),
      },
    };
  }

  async #assignee(
    project: Project,
    filters: ListFilters,
  ): Promise<{ value: number | 'null'; label: string } | undefined> {
    if (filters.assignedTo === undefined) {
      return filters.assignedToMe ? { value: (await this.currentUser()).id, label: 'me' } : undefined;
    }
    if (filters.assignedToMe) {
      throw new TaigaError('Pass either `assigned_to_me` or `assigned_to`, not both.');
    }
    if (UNASSIGNED.has(fold(filters.assignedTo))) return { value: 'null', label: 'nobody' };
    const member = findMember(project, filters.assignedTo);
    return { value: member.id, label: member.name };
  }

  /** Which kind of item a reference number belongs to, and its id. Both missing: no such item. */
  async #resolve(project: Project, ref: number): Promise<{ kind?: ItemKind; id?: number }> {
    const resolved = await this.#http.get<RawResolved>('/resolver', { project: project.slug, ref });
    const kind = KINDS.find((candidate) => resolved[API[candidate].resolved] !== undefined);
    return kind === undefined ? {} : { kind, id: resolved[API[kind].resolved] as number };
  }

  /** The id behind a reference number that must be of one kind, e.g. the epic to filter stories by. */
  async #idOf(project: Project, ref: number, wanted: ItemKind, hint: string): Promise<number> {
    const { kind, id } = await this.#resolve(project, ref);
    if (kind === wanted && id !== undefined) return id;
    const label = API[wanted].label;
    throw new TaigaError(
      kind === undefined
        ? `Project "${project.name}" has no ${label} #${ref}. ${hint}`
        : `#${ref} in project "${project.name}" is ${article(API[kind].label)}, not ${article(label)}. ${hint}`,
      404,
    );
  }

  /** Turn what the user called a sprint into Taiga's filter, and into words for the answer. */
  async #sprintFilter(
    project: Project,
    wanted: string,
    /** Stories can be in no sprint (the backlog); Taiga cannot list tasks that way. */
    of: 'story' | 'task',
  ): Promise<{ query: Query; label: string }> {
    // A sprint that really is named "Backlog" or "Current" wins over the keyword.
    const named = project.sprints.find((sprint) => same(sprint.name, wanted) || same(sprint.slug, wanted));
    if (named !== undefined) return { query: { milestone: named.id }, label: `sprint "${named.name}"` };
    if (same(wanted, 'backlog')) {
      if (of === 'story') return { query: { milestone__isnull: true }, label: 'backlog (no sprint)' };
      throw new TaigaError(
        'Tasks cannot be listed by backlog. List the backlog stories with list_user_stories (sprint: "backlog"), then the tasks of one story with `story`.',
      );
    }
    if (!same(wanted, 'current')) {
      throw new TaigaError(
        `Project "${project.name}" has no sprint "${wanted}". Pass a sprint name from list_sprints` +
          (of === 'story' ? ', "current" or "backlog".' : ' or "current".'),
      );
    }

    const running = await this.#currentSprint(project);
    return { query: { milestone: running.id }, label: `current sprint "${running.name}"` };
  }

  /** The open sprint whose dates include today, or an error that lists the open ones. */
  async #currentSprint(project: Project): Promise<RawSprint> {
    const open = await this.#http.get<RawSprint[]>(
      '/milestones',
      { project: project.id, closed: false },
      { everything: true },
    );
    const today = localDay(this.#now());
    // Newest first, so with overlapping sprints the one that started last is taken.
    const running = open.find((sprint) => isRunning(sprint, today));
    if (running === undefined) {
      const others = open.map((s) => `"${s.name}" (${s.estimated_start} to ${s.estimated_finish})`);
      throw new TaigaError(
        `No sprint of project "${project.name}" is running today (${today}). ` +
          (others.length > 0
            ? `Open sprints: ${others.join(', ')}. Pass one of these names as \`sprint\`.`
            : 'It has no open sprint. Call list_sprints with closed: true to see past ones.'),
      );
    }
    return running;
  }
}

/* -------------------------- raw → trimmed shapes -------------------------- */

/** The id behind a name the user said, or an error that lists the names that exist. */
function find(project: Project, options: readonly Named[], wanted: string, what: string): number {
  const match = options.find((option) => same(option.name, wanted));
  if (match !== undefined) return match.id;
  throw new TaigaError(
    `Project "${project.name}" has no ${what} "${wanted}". It has: ${options.map((o) => o.name).join(', ') || 'none'}.`,
  );
}

/** The one member a name, part of a name, or a username points at; or an error that says who there is. */
function findMember(project: Project, wanted: string): Member {
  const key = fold(wanted);
  const show = (member: Member) => `${member.name} (${member.username})`;
  const exact = project.members.filter((m) => fold(m.name) === key || fold(m.username) === key);
  const matches =
    exact.length > 0
      ? exact
      : project.members.filter((m) => fold(m.name).includes(key) || fold(m.username).includes(key));
  const [only, ...others] = matches;
  if (only !== undefined && others.length === 0) return only;
  if (only === undefined) {
    const listed = project.members.slice(0, MEMBERS_LISTED).map(show).join(', ');
    const more = project.members.length - MEMBERS_LISTED;
    throw new TaigaError(
      `Project "${project.name}" has no member "${wanted}". Members: ${listed || 'none'}${more > 0 ? `, and ${more} more` : ''}.`,
    );
  }
  throw new TaigaError(
    `"${wanted}" matches several members of project "${project.name}": ${matches.map(show).join(', ')}. Pass the full name or the username.`,
  );
}

/** What Taiga's `q` filter gets: the words, or nothing when there are none. */
const searchWords = (search: string | undefined) => search?.trim() || undefined;

/** The last moment of a day, so that "to 2026-03-31" includes what happened on the 31st. */
const endOfDay = (date: string) => `${date}T23:59:59Z`;

/** A week without a single event in a project people work in is worth pointing out. */
const LOG_SILENT_DAYS = 7;

/** The day the activity log ends, when the question reaches past it or the log has gone quiet. */
function logEnd(newest: string | undefined, from: string | undefined, now: Date): string | undefined {
  if (newest === undefined) return undefined;
  const quiet = now.getTime() - Date.parse(newest) > LOG_SILENT_DAYS * 86_400_000;
  const askedPast = from !== undefined && newest.slice(0, 10) < from;
  return quiet || askedPast ? day(newest) : undefined;
}

const authorOf = (entry: RawHistoryEntry) => entry.user?.name || entry.user?.username || 'Unknown';

/** A value of a history entry, short enough for one line. */
function shown(value: unknown): string {
  if (value === null || value === undefined || value === '' || value === 'None') return 'none';
  if (Array.isArray(value) && value.every((v) => typeof v !== 'object' || v === null)) {
    return value.length === 0 ? 'none' : value.map(String).join(', ');
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 80 ? `${line.slice(0, 80)}…` : line;
}

/** What one history entry changed, in words: `status: New → In progress; assigned to: none → Linh Tran`. */
function describeChange(diff: Readonly<Record<string, unknown>>): string | undefined {
  const label = (key: string) => (key === 'milestone' ? 'sprint' : key.replaceAll('_', ' '));
  const parts: string[] = [];
  for (const [key, value] of Object.entries(diff)) {
    // Board positions say nothing, and an `_html` field repeats the change of the field it renders.
    if (SILENT_CHANGES.has(key) || key.endsWith('_order') || key.endsWith('_html')) continue;
    if (key.endsWith('_diff')) {
      parts.push(`${label(key.slice(0, -'_diff'.length))} edited`);
    } else if (Array.isArray(value) && value.length === 2) {
      parts.push(`${label(key)}: ${shown(value[0])} → ${shown(value[1])}`);
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      // Points are kept per role: { "Back": ["?", "3"] }. Attachments: { new: [...], deleted: [...] }.
      const inner = Object.entries(value).flatMap(([name, pair]) =>
        Array.isArray(pair) && pair.length === 2 && !Array.isArray(pair[0]) && typeof pair[0] !== 'object'
          ? [`${label(key)} (${name}): ${shown(pair[0])} → ${shown(pair[1])}`]
          : [],
      );
      parts.push(...(inner.length > 0 ? inner : [`${label(key)} changed`]));
    } else {
      parts.push(`${label(key)} changed`);
    }
  }
  return parts.length === 0 ? undefined : parts.join('; ');
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const round = (n: number) => Math.round(n * 10) / 10;

/** What `list_activity` can be narrowed to, and the Taiga models behind each. */
export type ActivityKind = 'story' | 'task' | 'issue' | 'epic' | 'wiki' | 'sprint';
const MODELS: Readonly<Record<string, { kind: ActivityKind; label: string }>> = {
  userstory: { kind: 'story', label: 'story' },
  task: { kind: 'task', label: 'task' },
  issue: { kind: 'issue', label: 'issue' },
  epic: { kind: 'epic', label: 'epic' },
  relateduserstory: { kind: 'epic', label: 'story' },
  wikipage: { kind: 'wiki', label: 'wiki page' },
  milestone: { kind: 'sprint', label: 'sprint' },
};

/** The object a timeline event is about, as much of it as the event carries. */
type Ref = {
  readonly ref?: number | undefined;
  readonly subject?: string | undefined;
  readonly slug?: string | undefined;
  readonly name?: string | undefined;
};
const isRef = (value: unknown): value is Ref => typeof value === 'object' && value !== null;

/** "story #42 Retry failed card payments", "wiki page release-steps", "sprint "Sprint 7"". */
function itemName(label: string, object: Ref | undefined): string {
  if (object === undefined) return label;
  if (object.ref !== undefined)
    return `${label} #${object.ref}${object.subject ? ` ${oneLine(object.subject)}` : ''}`;
  if (object.slug !== undefined && label === 'wiki page') return `${label} ${object.slug}`;
  if (object.name !== undefined) return `${label} "${object.name}"`;
  return label;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const COMMENT_IN_ACTIVITY = 300;

/** One timeline event in words, or nothing when it does not match or only reorders a board. */
function describeEvent(
  event: RawTimelineEvent,
  filters: { kind?: ActivityKind | undefined; commentsOnly?: boolean | undefined; ref?: number | undefined },
): Activity | undefined {
  const [, model = '', action = ''] = event.event_type.split('.');
  const known = MODELS[model];
  const data = event.data ?? {};
  if (filters.kind !== undefined && known?.kind !== filters.kind) return undefined;
  const comment = data.comment?.trim();
  if (filters.commentsOnly && !comment) return undefined;

  const own = isRef(data[model]) ? (data[model] as Ref) : undefined;
  let subject: string;
  let verb: string;
  if (model === 'relateduserstory') {
    const story = isRef(data['userstory']) ? (data['userstory'] as Ref) : undefined;
    const epic = isRef(data['epic']) ? (data['epic'] as Ref) : undefined;
    subject = `${itemName('story', { ref: story?.ref, subject: own?.subject ?? story?.subject })} ${action === 'delete' ? 'from' : 'to'} ${itemName('epic', epic === undefined ? undefined : { ref: epic.ref })}`;
    verb = action === 'create' ? 'linked' : action === 'delete' ? 'unlinked' : 'changed the link of';
  } else {
    subject = itemName(known?.label ?? model, own);
    verb =
      action === 'create'
        ? 'created'
        : action === 'delete'
          ? 'deleted'
          : comment
            ? 'commented on'
            : 'changed';
  }
  const refs = [own?.ref, isRef(data['userstory']) ? (data['userstory'] as Ref).ref : undefined];
  if (filters.ref !== undefined && !refs.includes(filters.ref)) return undefined;

  const changes = describeChange(data.values_diff ?? {});
  // Moving cards around a board is recorded too; it says nothing.
  if (action === 'change' && !comment && changes === undefined) return undefined;
  const parts = [
    `${verb} ${subject}`,
    changes,
    comment && `"${truncateText(oneLine(comment), COMMENT_IN_ACTIVITY)}"`,
  ];
  return {
    at: event.created.slice(0, 16).replace('T', ' '),
    author: data.user?.name || data.user?.username || 'Unknown',
    what: parts.filter(Boolean).join(' · '),
  };
}

const truncateText = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`;

function toTask(project: Project, task: RawTask): TaskSummary {
  return {
    ...toSummary(task),
    story: task.user_story_extra_info?.ref,
    sprint: nameOf(project.sprints, task.milestone),
    finished: day(task.finished_date ?? undefined),
  };
}

function toWikiSummary(page: RawWikiPage, links: readonly RawWikiLink[]): WikiPageSummary {
  return {
    slug: page.slug,
    title: links.find((link) => link.href === page.slug)?.title,
    modified: day(page.modified_date),
    edits: page.editions ?? 0,
    length: page.content?.length ?? 0,
  };
}

const nameOf = (options: readonly Named[], id: number | null | undefined) =>
  options.find((option) => option.id === id)?.name;

const named = (list: RawProjectDetail['severities']): Named[] =>
  (list ?? []).map(({ id, name }) => ({ id, name }));

/** Statuses also say whether they count as done. */
const statuses = (list: RawProjectDetail['us_statuses']): Named[] =>
  (list ?? []).map(({ id, name, is_closed }) => ({ id, name, closed: is_closed ?? false }));

function toProject(raw: RawProjectDetail): Project {
  return {
    id: raw.id,
    name: raw.name,
    slug: raw.slug,
    statuses: {
      story: statuses(raw.us_statuses),
      issue: statuses(raw.issue_statuses),
      epic: statuses(raw.epic_statuses),
      task: statuses(raw.task_statuses),
    },
    customFields: {
      story: named(raw.userstory_custom_attributes),
      issue: named(raw.issue_custom_attributes),
      epic: named(raw.epic_custom_attributes),
      task: named(raw.task_custom_attributes),
    },
    severities: named(raw.severities),
    priorities: named(raw.priorities),
    issueTypes: named(raw.issue_types),
    sprints: (raw.milestones ?? []).map(({ id, name, slug, closed }) => ({ id, name, slug, closed })),
    members: (raw.members ?? []).map((member) => ({
      id: member.id,
      username: member.username,
      name: member.full_name_display || member.full_name || member.username,
      role: member.role_name || undefined,
    })),
    description: raw.description?.trim() ?? '',
    isPrivate: raw.is_private ?? false,
    tags: Object.keys(raw.tags_colors ?? {}).sort((a, b) => a.localeCompare(b)),
    modules: (
      [
        ['backlog', raw.is_backlog_activated],
        ['kanban', raw.is_kanban_activated],
        ['issues', raw.is_issues_activated],
        ['epics', raw.is_epics_activated],
        ['wiki', raw.is_wiki_activated],
      ] as const
    ).flatMap(([name, on]) => (on ? [name] : [])),
  };
}

const isRunning = (sprint: RawSprint, today: string) =>
  !sprint.closed && sprint.estimated_start <= today && today <= sprint.estimated_finish;

function toSprint(sprint: RawSprint, today: string): SprintSummary {
  return {
    name: sprint.name,
    start: sprint.estimated_start,
    finish: sprint.estimated_finish,
    closed: sprint.closed,
    current: isRunning(sprint, today),
    totalPoints: sprint.total_points ?? 0,
    closedPoints: sprint.closed_points ?? 0,
    stories: sprint.user_stories?.length ?? 0,
    // By status, like the `closed` filter of the list tools. A story's own `is_closed` flag also
    // turns on when all its tasks are closed, which would disagree with the status shown.
    storiesDone: sprint.user_stories?.filter((story) => story.status_extra_info?.is_closed).length ?? 0,
  };
}

function toSummary(item: RawStory | RawIssue | RawEpic | RawTask) {
  return {
    ref: item.ref,
    subject: item.subject,
    status: item.status_extra_info?.name ?? 'Unknown',
    closed: item.status_extra_info?.is_closed ?? false,
    assignee: item.assigned_to_extra_info?.full_name_display,
    blocked: item.is_blocked ?? false,
  };
}

function issueNames(project: Project, issue: RawIssue) {
  return {
    type: nameOf(project.issueTypes, issue.type),
    severity: nameOf(project.severities, issue.severity),
    priority: nameOf(project.priorities, issue.priority),
  };
}

const tagName = (tag: RawTag) => (typeof tag === 'string' ? tag : tag[0]);

/* --------------------------------- writes --------------------------------- */

/** What Taiga answers to a read, a create or a change of any kind of item. */
type WrittenItem = RawStory & RawIssue & RawEpic & RawTask;

/** Taiga's web app keeps its items at these paths. */
const WEB_PATH: Readonly<Record<ItemKind, string>> = {
  story: 'us',
  task: 'task',
  issue: 'issue',
  epic: 'epic',
};

/**
 * The item in Taiga's web app. A self-hosted Taiga serves the app and the API from one address;
 * Taiga cloud serves its API from another host.
 */
function webAddress(apiBase: string, slug: string, kind: ItemKind, ref: number): string | undefined {
  try {
    const url = new URL(apiBase);
    if (url.hostname === 'api.taiga.io') url.hostname = 'tree.taiga.io';
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}/project/${encodeURIComponent(slug)}/${WEB_PATH[kind]}/${ref}`;
  } catch {
    return undefined;
  }
}

/** The fields that set who an item is assigned to. A story also keeps a list of assignees. */
function assignment(kind: ItemKind, who: { id: number | null }): Record<string, unknown> {
  return kind === 'story'
    ? { assigned_to: who.id, assigned_users: who.id === null ? [] : [who.id] }
    : { assigned_to: who.id };
}

/** Tags as Taiga stores them: trimmed, lower case, each once. */
function tagList(tags: readonly string[]): string[] {
  return [...new Set(tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
}

/** A description in a line of the answer: how long it is, not what it says. */
const characters = (text: string) => (text.trim() === '' ? '(empty)' : `(${text.trim().length} characters)`);

/** What the answer says about a new item: where Taiga put it and with what. */
function factsOfNew(kind: ItemKind, project: Project, item: WrittenItem): [string, string][] {
  const facts: [string, string | undefined][] = [
    ['Status', item.status_extra_info?.name],
    ['Assigned to', item.assigned_to_extra_info?.full_name_display ?? 'nobody'],
    [
      'User story',
      item.user_story_extra_info
        ? `#${item.user_story_extra_info.ref} ${item.user_story_extra_info.subject}`
        : undefined,
    ],
    ['Sprint', nameOf(project.sprints, item.milestone) ?? (kind === 'issue' ? undefined : 'none (backlog)')],
    ['Tags', (item.tags ?? []).map(tagName).join(', ') || undefined],
    ['Due', day(item.due_date ?? undefined)],
  ];
  if (kind === 'issue') {
    const names = issueNames(project, item);
    facts.push(['Type', names.type], ['Severity', names.severity], ['Priority', names.priority]);
  }
  return facts.filter((fact): fact is [string, string] => fact[1] !== undefined);
}

/** The facts that only one kind of item has, as label and value. Missing ones are left out. */
function factsOf(
  kind: ItemKind,
  project: Project,
  item: RawStory & RawIssue & RawEpic & RawTask,
): (readonly [string, string])[] {
  const facts: (readonly [string, string | undefined])[] = [
    ['Due', day(item.due_date ?? undefined)],
    ['Finished', day((kind === 'story' ? item.finish_date : item.finished_date) ?? undefined)],
  ];
  if (kind === 'story') {
    facts.push(
      ['Sprint', item.milestone_name ?? 'none (backlog)'],
      ['Points', item.total_points == null ? undefined : String(item.total_points)],
      ['Epics', item.epics?.map((epic) => `#${epic.ref} ${epic.subject}`).join('; ') || undefined],
    );
  } else if (kind === 'issue') {
    const names = issueNames(project, item);
    facts.push(['Type', names.type], ['Severity', names.severity], ['Priority', names.priority]);
  } else if (kind === 'task') {
    const story = item.user_story_extra_info;
    facts.push(
      ['User story', story ? `#${story.ref} ${story.subject}` : 'none'],
      ['Sprint', nameOf(project.sprints, item.milestone)],
    );
  } else {
    const counts = item.user_stories_counts;
    facts.push(['Stories', counts ? progress(counts.progress, counts.total) : undefined]);
  }
  const watchers = (item.watchers ?? []).map(
    (id) => project.members.find((member) => member.id === id)?.name ?? 'a former member',
  );
  facts.push(
    ['Watchers', watchers.join(', ') || undefined],
    ['Votes', item.total_voters ? String(item.total_voters) : undefined],
  );
  return facts.filter((fact): fact is readonly [string, string] => fact[1] !== undefined);
}
