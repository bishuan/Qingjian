// Generated from openapi.json by scripts/generate.mjs — do not edit.
export interface paths {
    "/api/ai/chat": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Stream an AI answer (SSE)
         * @description Streams Server-Sent Events: `delta` `{"text"}` for each piece of the answer, then `done` `{"cached"}`; or `error` `{"kind","message"}` with kind one of not_configured, key, quota, rate, network, timeout, model, server, bad_response, unknown. Rate limited per user; an identical conversation is answered from the cache.
         */
        post: operations["aiChat"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** AI provider (the key is never returned) */
        get: operations["getAISettings"];
        /**
         * Save the AI provider
         * @description The key is encrypted with AES-256-GCM before it is stored; an empty `apiKey` keeps the saved one.
         */
        put: operations["saveAISettings"];
        post?: never;
        /** Forget the AI provider and its key */
        delete: operations["deleteAISettings"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ai/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Test an AI provider (测试连接)
         * @description Sends a one-word request. Empty fields use the saved settings, so the form can be tested before it is saved. Failures are `ok: false` with the reason.
         */
        post: operations["testAI"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/annotations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Highlights and notes of every book
         * @description Newest first. Empty filters are ignored; `q` matches the passage, the note, the chapter, tags and the book title.
         */
        get: operations["listAnnotations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/annotations/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete a highlight or note */
        delete: operations["deleteAnnotation"];
        options?: never;
        head?: never;
        /**
         * Change a highlight or note
         * @description Only the given fields change; the same last-writer-wins rule as saveAnnotation.
         */
        patch: operations["updateAnnotation"];
        trace?: never;
    };
    "/api/annotations/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Export highlights and notes as Markdown
         * @description One book (`bookId`) or all books, grouped by book and chapter in reading order (F-NT-05).
         */
        get: operations["exportAnnotations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sign in */
        post: operations["login"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sign out */
        post: operations["logout"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Current user */
        get: operations["me"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/bookmarks/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete a bookmark */
        delete: operations["deleteBookmark"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/books": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the shelf
         * @description Books ordered by most recently read, then most recently added. Includes the caller's progress.
         */
        get: operations["listBooks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/books/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Book details and chapters */
        get: operations["getBook"];
        put?: never;
        post?: never;
        /**
         * Remove a book from the shelf
         * @description Removes the book with its reading progress and bookmarks. A book in the uploads library is deleted from disk; a book in any other library keeps its file, and later scans skip it until the same file is uploaded again.
         */
        delete: operations["deleteBook"];
        options?: never;
        head?: never;
        /** Change the book type (e.g. mark as 专业书) */
        patch: operations["updateBook"];
        trace?: never;
    };
    "/api/books/{id}/annotations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Highlights and notes of a book
         * @description In reading order (position, then creation).
         */
        get: operations["listBookAnnotations"];
        put?: never;
        /**
         * Add or replace a highlight or note
         * @description `id` may be client-generated (offline creation). Last writer wins on `updatedAt`: a stale write leaves the stored annotation alone and returns it. `kind` follows `body`: a highlight with a thought is a note, a note without one a highlight (AI notes stay `ai`).
         */
        post: operations["saveAnnotation"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/books/{id}/bookmarks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Bookmarks of a book */
        get: operations["listBookmarks"];
        put?: never;
        /**
         * Add or update a bookmark
         * @description `id` may be a client-generated UUIDv7 (offline creation).
         */
        post: operations["saveBookmark"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/books/{id}/cover": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Cover thumbnail (JPEG, 600px wide) */
        get: operations["getCover"];
        /**
         * Provide a cover for a book that has none
         * @description PDF covers are rendered by the client (pdf.js decodes JPEG 2000 / JBIG2 scans the server cannot) and uploaded here once. Accepts JPEG, PNG or WebP up to 5 MiB; refused with 409 when the book already has a cover.
         */
        put: operations["setCover"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/books/{id}/file": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Download the book file (supports Range)
         * @description TXT books are served converted to EPUB unless `original=true`, so that every text format is read through the same engine and addressed with EPUB CFIs.
         */
        get: operations["getBookFile"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/books/{id}/pages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Comic page list with sizes and episodes */
        get: operations["listPages"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/books/{id}/pages/{n}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * One comic page, optionally scaled to a width
         * @description `w` is rounded up to 360/540/720/1080/1440/2160; scaled pages are cached on disk. Pages are never upscaled.
         */
        get: operations["getPage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/books/{id}/progress": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reading position */
        get: operations["getProgress"];
        /**
         * Save reading position
         * @description Last writer wins on `updatedAt` (client clock, unix ms). A stale update is ignored and the stored position is returned, so the client can offer to jump. `readSeconds` adds reading time to `day` (the client's local date) on this device's row (`deviceId`); totals add up every device.
         */
        put: operations["saveProgress"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/books/match": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Find books by content hash
         * @description Which of the given files are on the shelf, by the SHA-256 of their content (the hash the scanner and the upload compute over the original file). The Android app links books it imported itself to the same book here, so their highlights, notes and progress sync. Books whose file is missing are not matched.
         */
        post: operations["matchBooks"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/books/upload": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Upload a book file
         * @description Send one file as `multipart/form-data` in the field `file`. The body is streamed to disk (never buffered in memory), checked against its extension's magic bytes, written to the upload target library under a cleaned, non-colliding name and indexed immediately. Identical content already on the shelf is not stored twice: the existing book is returned with `status: exists` and HTTP 200.
         *
         *     Errors: 400 malformed request, 413 larger than `maxBytes`, 415 extension not accepted, 422 content does not match the extension (`errors[0].message` = `content_mismatch`, `value` = detected type) or the file is empty (`empty_file`), 409 the target library is not writable, 507 the disk is full.
         */
        post: operations["uploadBook"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/fs/dirs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Browse server directories
         * @description Lists the sub-directories of `path` (default: the browse root) for choosing a library path. Confined to the `browse_root` setting (QJ_BROWSE_ROOT, default `/`).
         */
        get: operations["listDirectories"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/groups": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Shelf groups
         * @description The caller's 书架分组 in order, each with the ids of its books.
         */
        get: operations["listGroups"];
        put?: never;
        /** Create a shelf group */
        post: operations["createGroup"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/groups/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Delete a shelf group
         * @description The books stay on the shelf.
         */
        delete: operations["deleteGroup"];
        options?: never;
        head?: never;
        /** Rename or move a shelf group */
        patch: operations["updateGroup"];
        trace?: never;
    };
    "/api/groups/{id}/books/{bookId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Put a book in a group */
        put: operations["addGroupBook"];
        post?: never;
        /** Take a book out of a group */
        delete: operations["removeGroupBook"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Liveness probe */
        get: operations["health"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ideas": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Ideas, newest first
         * @description `q` matches the idea, its source passage and the source book title.
         */
        get: operations["listIdeas"];
        put?: never;
        /**
         * Add or replace an idea
         * @description With `bookId` (and `locator` / `chapter` / `quote`) the idea links back to the passage it was taken from (F-ID-03). `id` may be client-generated; last writer wins on `updatedAt`.
         */
        post: operations["saveIdea"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/ideas/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete an idea */
        delete: operations["deleteIdea"];
        options?: never;
        head?: never;
        /** Change an idea */
        patch: operations["updateIdea"];
        trace?: never;
    };
    "/api/ideas/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Export ideas as Markdown
         * @description `bookId` limits the export to ideas taken from one book.
         */
        get: operations["exportIdeas"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/libraries": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List book directories */
        get: operations["listLibraries"];
        put?: never;
        /**
         * Add a book directory
         * @description The path must be an absolute directory readable by the server (e.g. the /books mount). A scan starts immediately.
         */
        post: operations["createLibrary"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/libraries/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Remove a book directory
         * @description Removes the library and its books from the index. Files on disk are never touched.
         */
        delete: operations["deleteLibrary"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/libraries/{id}/scan": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Scan a book directory now */
        post: operations["scanLibrary"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/prefs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Synced preferences
         * @description Preferences that follow the user across devices: `reader.theme` (paper / green / sepia / night), `reader.fontSize` (px), `reader.font` (serif / kai / sans), `reader.spacing` (compact / standard / loose). Device-local settings are never stored here.
         */
        get: operations["getPrefs"];
        /**
         * Save synced preferences
         * @description Per key, the newer `updatedAt` wins (default: now). Unknown keys and invalid values are refused with 422 and nothing is saved.
         */
        put: operations["savePrefs"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/setup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** First-run status */
        get: operations["getSetupStatus"];
        put?: never;
        /**
         * Create the first administrator
         * @description Only allowed while no account exists. Signs the new admin in.
         */
        post: operations["setup"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/stats": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reading time today, this week and the streak */
        get: operations["getStats"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sync/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Sync notifications (Server-Sent Events)
         * @description Stays open. Sends `event: hello` with the current cursor on connect, `event: changed` (`id` and `data.cursor`: the newest cursor) whenever the user's data changes on any device, and a `: ping` comment every 25 s. Only a notification: pull to get the changes. Reconnect with `Last-Event-ID` (or `?since=`) to hear at once about changes missed while disconnected. Same authentication as the rest of the API (session cookie or bearer token).
         */
        get: operations["syncEvents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sync/pull": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Changes after a cursor
         * @description Every record of the user that changed after `since` (their seq), as it is now, oldest first; deletes come as tombstones. Shared changes (books added to or removed from a library) are included. Keep `cursor` and pass it next time.
         */
        get: operations["syncPull"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sync/push": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Apply local changes
         * @description Last writer wins per record on `updatedAt` (hybrid logical clock). When a note's or an idea's text was edited on both sides since `base`, the newer text wins and the older is saved as a conflict copy. A delete wins over edits made before it; an edit after a delete brings the record back.
         */
        post: operations["syncPush"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tts/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 听书 cloud voice (the key is never returned) */
        get: operations["getTTSSettings"];
        /**
         * Save the 听书 cloud voice
         * @description The key is encrypted with AES-256-GCM before it is stored. An empty `apiKey` keeps the saved one, or takes the AI 助读 key when that provider has the same base URL.
         */
        put: operations["saveTTSSettings"];
        post?: never;
        /** Forget the 听书 cloud voice and its key */
        delete: operations["deleteTTSSettings"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tts/speak": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Read a sentence aloud with the cloud voice
         * @description Returns the audio (audio/mpeg unless the service answers another audio type). Identical requests (endpoint, model, voice, speed, text) are served from a size-capped cache on disk; `X-TTS-Cache` says hit or miss. Failures are problem details whose `detail` is the reason: not_configured (409), rate (429), timeout (504), or key, quota, network, model, server, bad_response, unknown (502).
         */
        post: operations["ttsSpeak"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/tts/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Test a speech endpoint (测试)
         * @description Reads a short phrase. Empty fields use the saved settings (and the AI 助读 key for the same base URL), so the form can be tested before it is saved. Failures are `ok: false` with the reason.
         */
        post: operations["testTTS"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/uploads/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Upload limits and target library */
        get: operations["getUploadSettings"];
        /**
         * Change the upload target library
         * @description `libraryId` empty restores the default `<data dir>/uploads` library; `path` (instead of `libraryId`) chooses a folder, registering it as a library when it is not one yet. The directory must be writable. When the previous location is Qingjian's own (the default library, or a folder that was empty when it was chosen here), the books imported there are moved to the new location with their progress and notes, and the old library and folder are removed once empty; `moved` says how many books moved and `moveFailed` how many stayed behind.
         */
        put: operations["updateUploadSettings"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        AIChatInputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/AIChatInputBody.json
             */
            readonly $schema?: string;
            /** @description Built by the client from packages/core/src/ai (system prompt with the passage, earlier turns, the new ask) */
            messages: components["schemas"]["AIMessage"][];
        };
        AIMessage: {
            content: string;
            /** @enum {string} */
            role: "system" | "user" | "assistant";
        };
        AISettings: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/AISettings.json
             */
            readonly $schema?: string;
            /**
             * @description Protocol: auto (chat completions, then the Responses API when the endpoint says chat completions is gone), chat or responses
             * @enum {string}
             */
            api: "auto" | "chat" | "responses";
            baseUrl: string;
            /** @description A base URL, model and key are saved */
            configured: boolean;
            /** @description Last four characters of the saved key, for ••••1234 */
            keyLast4: string;
            model: string;
            /**
             * Format: int64
             * @description Unix ms
             */
            updatedAt?: number;
        };
        AISettingsInputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/AISettingsInputBody.json
             */
            readonly $schema?: string;
            /**
             * @description Protocol (接口类型); empty is auto
             * @enum {string}
             */
            api?: "auto" | "chat" | "responses";
            /** @description Empty keeps the saved key */
            apiKey?: string;
            /** @description OpenAI-compatible base URL, e.g. https://api.openai.com/v1 */
            baseUrl: string;
            model: string;
        };
        AITestInputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/AITestInputBody.json
             */
            readonly $schema?: string;
            /**
             * @description Protocol; empty uses the saved one (auto when none)
             * @enum {string}
             */
            api?: "auto" | "chat" | "responses";
            apiKey?: string;
            baseUrl?: string;
            model?: string;
        };
        AITestOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/AITestOutputBody.json
             */
            readonly $schema?: string;
            /**
             * @description The protocol that answered (auto mode tries chat completions, then the Responses API)
             * @enum {string}
             */
            api?: "chat" | "responses";
            /**
             * @description Why it failed
             * @enum {string}
             */
            kind?: "not_configured" | "key" | "quota" | "rate" | "network" | "timeout" | "model" | "server" | "bad_response" | "unknown";
            /** Format: int64 */
            latencyMs: number;
            /** @description Detail from the AI service */
            message?: string;
            ok: boolean;
        };
        Annotation: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/Annotation.json
             */
            readonly $schema?: string;
            body: string;
            bookId: string;
            bookTitle: string;
            chapter: string;
            /** @enum {string} */
            color: "teal" | "amber" | "blue" | "rose";
            /**
             * Format: int64
             * @description When the colour last changed
             */
            colorAt: number;
            /**
             * Format: int64
             * @description Unix ms
             */
            createdAt: number;
            id: string;
            /**
             * @description highlight: a marked passage; note: with the reader's thought in body; ai: an AI explanation in body
             * @enum {string}
             */
            kind: "highlight" | "note" | "ai";
            /** @description EPUB CFI range of the passage */
            locator: string;
            /**
             * Format: double
             * @description 0..1 through the book; orders a book's notes
             */
            position: number;
            /** @description The passage text */
            quote: string;
            tags: string[];
            /**
             * Format: int64
             * @description When body, kind or tags last changed (hybrid logical clock)
             */
            textAt: number;
            /**
             * Format: int64
             * @description Unix ms; last writer wins
             */
            updatedAt: number;
        };
        AnnotationInput: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/AnnotationInput.json
             */
            readonly $schema?: string;
            body?: string;
            chapter?: string;
            /**
             * @default teal
             * @enum {string}
             */
            color: "teal" | "amber" | "blue" | "rose";
            /**
             * Format: int64
             * @description When the colour last changed; inferred when absent
             */
            colorAt?: number;
            /**
             * Format: int64
             * @description Client time, unix ms; defaults to updatedAt
             */
            createdAt?: number;
            /** @description Client-generated id (UUIDv7) for offline creation */
            id?: string;
            /**
             * @default highlight
             * @enum {string}
             */
            kind: "highlight" | "note" | "ai";
            locator: string;
            /** Format: double */
            position?: number;
            quote?: string;
            tags?: string[];
            /**
             * Format: int64
             * @description When the text (body, kind, tags) last changed; inferred from the stored version when absent
             */
            textAt?: number;
            /**
             * Format: int64
             * @description Client time of the change, unix ms; defaults to now
             */
            updatedAt?: number;
        };
        AnnotationPatch: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/AnnotationPatch.json
             */
            readonly $schema?: string;
            body?: string;
            /** @enum {string} */
            color?: "teal" | "amber" | "blue" | "rose";
            /** @enum {string} */
            kind?: "highlight" | "note" | "ai";
            tags?: string[];
            /**
             * Format: int64
             * @description Client time of the change, unix ms; defaults to now
             */
            updatedAt?: number;
        };
        AnnotationsOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/AnnotationsOutputBody.json
             */
            readonly $schema?: string;
            annotations: components["schemas"]["Annotation"][];
        };
        Book: {
            /** Format: int64 */
            addedAt: number;
            authors: string[];
            /**
             * @description ttb marks a vertical-scroll webtoon
             * @enum {string}
             */
            direction: "ltr" | "rtl" | "ttb";
            /** @description Set when the file could not be parsed */
            error?: string;
            /** @enum {string} */
            format: "epub" | "txt" | "pdf" | "cbz" | "cbr" | "cb7" | "mobi" | "azw3" | "fb2";
            hasCover: boolean;
            /** @description SHA-256 of the original file (the same book on another device has the same hash) */
            hash: string;
            id: string;
            /** @description Filed in a series folder of the import library (系列导入) */
            inSeries: boolean;
            lang: string;
            /** Format: int64 */
            pageCount: number;
            progress?: components["schemas"]["ProgressView"];
            /** @description The series: its folder in the import library, else the file's own metadata */
            series: string;
            title: string;
            /** @enum {string} */
            type: "novel" | "pro" | "comic";
            /** @description In the uploads library: deleting the book also deletes its file */
            uploaded: boolean;
            /** @description The level between series and book the user named (a 卷, a 季, a character); empty when none */
            volume: string;
        };
        BookDetail: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/BookDetail.json
             */
            readonly $schema?: string;
            /** Format: int64 */
            addedAt: number;
            authors: string[];
            chapters: components["schemas"]["Chapter"][];
            description: string;
            /**
             * @description ttb marks a vertical-scroll webtoon
             * @enum {string}
             */
            direction: "ltr" | "rtl" | "ttb";
            /** @description Set when the file could not be parsed */
            error?: string;
            /** @enum {string} */
            format: "epub" | "txt" | "pdf" | "cbz" | "cbr" | "cb7" | "mobi" | "azw3" | "fb2";
            hasCover: boolean;
            /** @description SHA-256 of the original file (the same book on another device has the same hash) */
            hash: string;
            id: string;
            /** @description Filed in a series folder of the import library (系列导入) */
            inSeries: boolean;
            lang: string;
            libraryId: string;
            /** Format: int64 */
            pageCount: number;
            progress?: components["schemas"]["ProgressView"];
            publisher: string;
            /** @description The series: its folder in the import library, else the file's own metadata */
            series: string;
            /** Format: int64 */
            size: number;
            subjects: string[];
            title: string;
            /** @enum {string} */
            type: "novel" | "pro" | "comic";
            /** @description In the uploads library: deleting the book also deletes its file */
            uploaded: boolean;
            /** @description The level between series and book the user named (a 卷, a 季, a character); empty when none */
            volume: string;
        };
        Bookmark: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/Bookmark.json
             */
            readonly $schema?: string;
            id: string;
            label: string;
            locator: string;
            /** Format: int64 */
            updatedAt: number;
        };
        BookmarksOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/BookmarksOutputBody.json
             */
            readonly $schema?: string;
            bookmarks: components["schemas"]["Bookmark"][];
        };
        BookMatch: {
            bookId: string;
            /** @description Lowercase hex SHA-256 of the book file, as asked */
            hash: string;
        };
        BookMatchOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/BookMatchOutputBody.json
             */
            readonly $schema?: string;
            /** @description One entry per known hash; unknown and malformed hashes are left out */
            matches: components["schemas"]["BookMatch"][];
        };
        BooksOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/BooksOutputBody.json
             */
            readonly $schema?: string;
            books: components["schemas"]["Book"][];
            /** @description Present books per type (novel / pro / comic) */
            counts: {
                [key: string]: number;
            };
        };
        Chapter: {
            /** @description EPUB href, or the first page index for comics */
            href: string;
            /** Format: int64 */
            index: number;
            /** Format: int64 */
            pageCount: number;
            title: string;
        };
        CreateLibraryRequest: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/CreateLibraryRequest.json
             */
            readonly $schema?: string;
            /**
             * @default mixed
             * @enum {string}
             */
            kind: "books" | "comics" | "mixed";
            name?: string;
            path: string;
            /** @description Shared with all users (multi-user mode) */
            shared?: boolean;
        };
        DirEntry: {
            name: string;
            path: string;
        };
        DirListingOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/DirListingOutputBody.json
             */
            readonly $schema?: string;
            entries: components["schemas"]["DirEntry"][];
            /** @description Parent directory; empty at the browse root */
            parent: string;
            /** @description Resolved absolute path */
            path: string;
            /** @description The browse root (browse_root setting) */
            root: string;
            /** @description More than 1000 sub-directories; only the first are listed */
            truncated: boolean;
        };
        ErrorDetail: {
            /** @description Where the error occurred, e.g. 'body.items[3].tags' or 'path.thing-id' */
            location?: string;
            /** @description Error message text */
            message?: string;
            /** @description The value at the given location */
            value?: unknown;
        };
        ErrorModel: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/ErrorModel.json
             */
            readonly $schema?: string;
            /**
             * @description A human-readable explanation specific to this occurrence of the problem.
             * @example Property foo is required but is missing.
             */
            detail?: string;
            /** @description Optional list of individual error details */
            errors?: components["schemas"]["ErrorDetail"][];
            /**
             * Format: uri
             * @description A URI reference that identifies the specific occurrence of the problem.
             * @example https://example.com/error-log/abc123
             */
            instance?: string;
            /**
             * Format: int64
             * @description HTTP status code
             * @example 400
             */
            status?: number;
            /**
             * @description A short, human-readable summary of the problem type. This value should not change between occurrences of the error.
             * @example Bad Request
             */
            title?: string;
            /**
             * Format: uri
             * @description A URI reference to human-readable documentation for the error.
             * @default about:blank
             * @example https://example.com/errors/example
             */
            type: string;
        };
        Group: {
            bookIds: string[];
            /** Format: int64 */
            createdAt: number;
            id: string;
            name: string;
            /** Format: int64 */
            nameAt: number;
            /**
             * Format: double
             * @description Groups are listed by position, then creation
             */
            position: number;
            /** Format: int64 */
            positionAt: number;
            /**
             * Format: int64
             * @description Hybrid logical clock, unix ms
             */
            updatedAt: number;
        };
        GroupInput: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/GroupInput.json
             */
            readonly $schema?: string;
            /** @description Client-generated id (UUIDv7) */
            id?: string;
            name: string;
            /**
             * Format: double
             * @description Default: after the last group
             */
            position?: number;
        };
        GroupPatch: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/GroupPatch.json
             */
            readonly $schema?: string;
            name?: string;
            /** Format: double */
            position?: number;
        };
        GroupsOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/GroupsOutputBody.json
             */
            readonly $schema?: string;
            groups: components["schemas"]["Group"][];
        };
        HealthOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/HealthOutputBody.json
             */
            readonly $schema?: string;
            /** @example ok */
            status: string;
            version: string;
        };
        Idea: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/Idea.json
             */
            readonly $schema?: string;
            body: string;
            /** @description Source book, when taken while reading */
            bookId?: string;
            bookTitle?: string;
            chapter?: string;
            /** Format: int64 */
            createdAt: number;
            id: string;
            /**
             * @description sticky: the yellow note card; voice is reserved
             * @enum {string}
             */
            kind: "text" | "sticky" | "voice";
            /** @description EPUB CFI of the source passage */
            locator?: string;
            quote?: string;
            /** Format: int64 */
            updatedAt: number;
        };
        IdeaInput: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/IdeaInput.json
             */
            readonly $schema?: string;
            body: string;
            bookId?: string;
            chapter?: string;
            /** Format: int64 */
            createdAt?: number;
            id?: string;
            /**
             * @default text
             * @enum {string}
             */
            kind: "text" | "sticky";
            locator?: string;
            quote?: string;
            /** Format: int64 */
            updatedAt?: number;
        };
        IdeaPatch: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/IdeaPatch.json
             */
            readonly $schema?: string;
            body?: string;
            /** @enum {string} */
            kind?: "text" | "sticky";
            /** Format: int64 */
            updatedAt?: number;
        };
        IdeasOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/IdeasOutputBody.json
             */
            readonly $schema?: string;
            ideas: components["schemas"]["Idea"][];
        };
        LibrariesOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/LibrariesOutputBody.json
             */
            readonly $schema?: string;
            libraries: components["schemas"]["Library"][];
        };
        Library: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/Library.json
             */
            readonly $schema?: string;
            /** Format: int64 */
            bookCount: number;
            id: string;
            /** @enum {string} */
            kind: "books" | "comics" | "mixed";
            lastError?: string;
            /**
             * Format: int64
             * @description Unix ms, 0 if never scanned
             */
            lastScanAt: number;
            name: string;
            path: string;
            scan: components["schemas"]["ScanStatus"];
            shared: boolean;
        };
        LoginRequest: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/LoginRequest.json
             */
            readonly $schema?: string;
            /** @description Username */
            name: string;
            password: string;
        };
        MatchBooksRequest: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/MatchBooksRequest.json
             */
            readonly $schema?: string;
            /** @description Hex SHA-256 of book files (case-insensitive); a phone library sends them in batches */
            hashes: string[];
        };
        MeOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/MeOutputBody.json
             */
            readonly $schema?: string;
            multiUser: boolean;
            user: components["schemas"]["User"];
        };
        PagesOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/PagesOutputBody.json
             */
            readonly $schema?: string;
            chapters: components["schemas"]["Chapter"][];
            /** @enum {string} */
            direction: "ltr" | "rtl" | "ttb";
            pages: components["schemas"]["PageView"][];
        };
        PageView: {
            /**
             * Format: int64
             * @description Index into chapters
             */
            chapter: number;
            /** Format: int64 */
            height: number;
            /** Format: int64 */
            index: number;
            /** Format: int64 */
            width: number;
        };
        PrefsOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/PrefsOutputBody.json
             */
            readonly $schema?: string;
            prefs: {
                [key: string]: components["schemas"]["PrefValue"];
            };
        };
        PrefValue: {
            /**
             * Format: int64
             * @description When it was set (hybrid logical clock, unix ms); a newer value wins per key
             */
            updatedAt?: number;
            /** @description A JSON value (see the key list) */
            value: unknown;
        };
        ProgressView: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/ProgressView.json
             */
            readonly $schema?: string;
            chapter: string;
            finished: boolean;
            /** @description EPUB CFI, or the 0-based page index for comics */
            locator: string;
            /** Format: double */
            percent: number;
            /**
             * Format: int64
             * @description Unix ms
             */
            updatedAt: number;
        };
        Result: {
            /** Format: int64 */
            added: number;
            /** Format: int64 */
            duplicates: number;
            errors?: string[];
            /** Format: int64 */
            failed: number;
            /** Format: int64 */
            missing: number;
            /** Format: int64 */
            moved: number;
            /** Format: int64 */
            unchanged: number;
            /** Format: int64 */
            updated: number;
        };
        SaveBookmarkRequest: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/SaveBookmarkRequest.json
             */
            readonly $schema?: string;
            id?: string;
            label?: string;
            locator: string;
        };
        SavePrefsRequest: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/SavePrefsRequest.json
             */
            readonly $schema?: string;
            prefs: {
                [key: string]: components["schemas"]["PrefValue"];
            };
        };
        SaveProgressRequest: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/SaveProgressRequest.json
             */
            readonly $schema?: string;
            chapter?: string;
            /** @description YYYY-MM-DD */
            day?: string;
            deviceId?: string;
            finished?: boolean;
            locator: string;
            /** Format: double */
            percent: number;
            /** Format: int64 */
            readSeconds?: number;
            /**
             * Format: int64
             * @description Client time of the change, unix ms; defaults to now
             */
            updatedAt?: number;
        };
        ScanStatus: {
            /**
             * Format: int64
             * @description Unix ms of the last update
             */
            at: number;
            error?: string;
            /** Format: double */
            progress: number;
            result?: components["schemas"]["Result"];
            /** @enum {string} */
            status: "idle" | "queued" | "running" | "done" | "failed";
        };
        SessionOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/SessionOutputBody.json
             */
            readonly $schema?: string;
            /** @description Opaque session token; browsers can ignore it and rely on the cookie */
            token: string;
            user: components["schemas"]["User"];
        };
        SetupRequest: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/SetupRequest.json
             */
            readonly $schema?: string;
            /** @description Username */
            name: string;
            password: string;
        };
        SetupStatusOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/SetupStatusOutputBody.json
             */
            readonly $schema?: string;
            /** @description False in the default single-user mode */
            multiUser: boolean;
            /** @description True until the first admin account is created */
            needsSetup: boolean;
            version: string;
        };
        StatsOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/StatsOutputBody.json
             */
            readonly $schema?: string;
            /** Format: int64 */
            goalMinutes: number;
            /** Format: int64 */
            streakDays: number;
            /** Format: int64 */
            todayMinutes: number;
            /**
             * Format: int64
             * @description Reading time today, added up over every device
             */
            todaySeconds: number;
            /** Format: int64 */
            weekMinutes: number;
            /**
             * Format: int64
             * @description The last seven days, every device
             */
            weekSeconds: number;
        };
        SyncAnnotationPush: {
            body?: string;
            bookId: string;
            chapter?: string;
            /**
             * @default teal
             * @enum {string}
             */
            color: "teal" | "amber" | "blue" | "rose";
            /**
             * Format: int64
             * @description When the colour last changed; inferred when absent
             */
            colorAt?: number;
            /**
             * Format: int64
             * @description Client time, unix ms; defaults to updatedAt
             */
            createdAt?: number;
            /** @description Client-generated id (UUIDv7) for offline creation */
            id?: string;
            /**
             * @default highlight
             * @enum {string}
             */
            kind: "highlight" | "note" | "ai";
            locator: string;
            /** Format: double */
            position?: number;
            quote?: string;
            tags?: string[];
            /**
             * Format: int64
             * @description When the text (body, kind, tags) last changed; inferred from the stored version when absent
             */
            textAt?: number;
            /**
             * Format: int64
             * @description Client time of the change, unix ms; defaults to now
             */
            updatedAt?: number;
        };
        SyncBook: {
            format: string;
            /** @description SHA-256 of the file content */
            hash: string;
            missing: boolean;
            title: string;
            type: string;
        };
        SyncBookmark: {
            bookId: string;
            chapter?: string;
            /** Format: int64 */
            createdAt?: number;
            label?: string;
            locator: string;
            /** Format: double */
            percent?: number;
        };
        SyncChange: {
            annotation?: components["schemas"]["Annotation"];
            book?: components["schemas"]["SyncBook"];
            bookmark?: components["schemas"]["SyncBookmark"];
            /** @description A tombstone (or a removed book / progress): delete it locally */
            deleted: boolean;
            /** @enum {string} */
            entity: "progress" | "bookmark" | "annotation" | "idea" | "book" | "group" | "member" | "pref" | "reading";
            group?: components["schemas"]["SyncGroup"];
            /** @description Record id; for progress the book id */
            id: string;
            idea?: components["schemas"]["Idea"];
            /** @description Also on a deleted member: which pair left */
            member?: components["schemas"]["SyncMember"];
            pref?: components["schemas"]["SyncPref"];
            progress?: components["schemas"]["SyncProgress"];
            reading?: components["schemas"]["SyncReading"];
            /** Format: int64 */
            seq: number;
            /**
             * Format: int64
             * @description Hybrid logical clock, unix ms
             */
            updatedAt: number;
        };
        SyncGroup: {
            /** Format: int64 */
            createdAt?: number;
            name: string;
            /**
             * Format: int64
             * @description When the name last changed (hybrid logical clock)
             */
            nameAt?: number;
            /** Format: double */
            position: number;
            /**
             * Format: int64
             * @description When the position last changed (hybrid logical clock)
             */
            positionAt?: number;
        };
        SyncMember: {
            bookId: string;
            groupId: string;
        };
        SyncPref: {
            value: unknown;
        };
        SyncProgress: {
            bookId: string;
            chapter: string;
            deviceId: string;
            finished: boolean;
            locator: string;
            /** Format: double */
            percent: number;
            /** Format: int64 */
            updatedAt: number;
        };
        SyncProgressPush: {
            chapter?: string;
            finished?: boolean;
            locator: string;
            /** Format: double */
            percent: number;
        };
        SyncPullOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/SyncPullOutputBody.json
             */
            readonly $schema?: string;
            changes: components["schemas"]["SyncChange"][];
            /**
             * Format: int64
             * @description Pass as since next time
             */
            cursor: number;
            /** @description More changes wait: pull again right away */
            more: boolean;
            /** @description The cursor was older than the tombstone purge: this is a full pull from 0; records not in it were deleted */
            reset: boolean;
        };
        SyncPushItem: {
            annotation?: components["schemas"]["SyncAnnotationPush"];
            /**
             * Format: int64
             * @description The record's updatedAt when this device last synced it (0: never); detects edits on both sides
             */
            base?: number;
            bookmark?: components["schemas"]["SyncBookmark"];
            /** @enum {string} */
            entity: "progress" | "bookmark" | "annotation" | "idea" | "group" | "member" | "pref" | "reading";
            group?: components["schemas"]["SyncGroup"];
            /** @description Record id; for progress and reading the book id, for a member groupId|bookId, for a pref its key */
            id: string;
            idea?: components["schemas"]["IdeaInput"];
            /** @description For a member, upsert (put the book in) or delete (take it out) */
            member?: components["schemas"]["SyncMember"];
            /** @enum {string} */
            op: "upsert" | "delete";
            pref?: components["schemas"]["SyncPref"];
            progress?: components["schemas"]["SyncProgressPush"];
            reading?: components["schemas"]["SyncReading"];
            /**
             * Format: int64
             * @description Hybrid logical clock of the change (for a delete: when it was deleted)
             */
            updatedAt: number;
        };
        SyncPushOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/SyncPushOutputBody.json
             */
            readonly $schema?: string;
            /**
             * Format: int64
             * @description The newest cursor after the push (pull to receive other devices' changes)
             */
            cursor: number;
            results: components["schemas"]["SyncPushResult"][];
        };
        SyncPushRequest: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/SyncPushRequest.json
             */
            readonly $schema?: string;
            changes: components["schemas"]["SyncPushItem"][];
            deviceId?: string;
        };
        SyncPushResult: {
            /** @description The conflict copy holding the older text */
            conflictId?: string;
            entity: string;
            error?: string;
            id: string;
            /**
             * @description applied: stored; stale: the server has a newer version (pull it); merged: an annotation or a shelf group was merged field by field with the server's (pull the result); conflict: both sides edited the text, the newer won and the older is in conflictId; missing: the book is not on the server; invalid: the change was malformed
             * @enum {string}
             */
            status: "applied" | "stale" | "merged" | "conflict" | "missing" | "invalid";
            /** Format: int64 */
            updatedAt: number;
        };
        SyncReading: {
            bookId: string;
            day: string;
            /** @description In a pull: the device that read (compare with your own id) */
            deviceId?: string;
            /** Format: int64 */
            seconds: number;
        };
        TTSSettings: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/TTSSettings.json
             */
            readonly $schema?: string;
            baseUrl: string;
            /** @description A base URL, model, voice and key are saved */
            configured: boolean;
            /** @description Last four characters of the saved key, for ••••1234 */
            keyLast4: string;
            model: string;
            /**
             * Format: int64
             * @description Unix ms
             */
            updatedAt?: number;
            voice: string;
        };
        TTSSettingsInputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/TTSSettingsInputBody.json
             */
            readonly $schema?: string;
            /** @description Empty keeps the saved key, or uses the AI 助读 key when the base URL is the same */
            apiKey?: string;
            /** @description OpenAI-compatible base URL, e.g. https://api.openai.com/v1 (POST {baseUrl}/audio/speech) */
            baseUrl: string;
            /** @example gpt-4o-mini-tts */
            model: string;
            /** @example alloy */
            voice: string;
        };
        TTSSpeakInputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/TTSSpeakInputBody.json
             */
            readonly $schema?: string;
            /**
             * Format: double
             * @description 0.25–4; empty is 1. The Web player asks for 1 and speeds up playback itself, so one cached clip serves every speed
             */
            speed?: number;
            /** @description The sentence (at most 1000 characters) */
            text: string;
            /** @description Empty: the saved voice */
            voice?: string;
        };
        TTSTestInputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/TTSTestInputBody.json
             */
            readonly $schema?: string;
            apiKey?: string;
            baseUrl?: string;
            model?: string;
            voice?: string;
        };
        TTSTestOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/TTSTestOutputBody.json
             */
            readonly $schema?: string;
            /**
             * Format: int64
             * @description Size of the test audio
             */
            bytes: number;
            /**
             * @description Why it failed
             * @enum {string}
             */
            kind?: "not_configured" | "key" | "quota" | "rate" | "network" | "timeout" | "model" | "server" | "bad_response" | "unknown";
            /** Format: int64 */
            latencyMs: number;
            /** @description Detail from the speech service */
            message?: string;
            ok: boolean;
        };
        UpdateBookRequest: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/UpdateBookRequest.json
             */
            readonly $schema?: string;
            /** @enum {string} */
            type: "novel" | "pro" | "comic";
        };
        UpdateUploadSettingsRequest: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/UpdateUploadSettingsRequest.json
             */
            readonly $schema?: string;
            libraryId: string;
            /** @description A folder to import into, instead of libraryId */
            path?: string;
        };
        UploadOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/UploadOutputBody.json
             */
            readonly $schema?: string;
            book: components["schemas"]["BookDetail"];
            /**
             * @description created: a new book was added; exists: identical content was already on the shelf and nothing was stored
             * @enum {string}
             */
            status: "created" | "exists";
        };
        UploadSettingsOutputBody: {
            /**
             * Format: uri
             * @description A URL to the JSON Schema for this object.
             * @example https://example.com/api/schemas/UploadSettingsOutputBody.json
             */
            readonly $schema?: string;
            /** @description Accepted file extensions, lower case with the dot */
            extensions: string[];
            /**
             * Format: int64
             * @description Per-file size limit in bytes
             */
            maxBytes: number;
            /**
             * Format: int64
             * @description After a change of the import location: books moved to it
             */
            moved?: number;
            /**
             * Format: int64
             * @description After a change of the import location: books that could not be moved and stayed
             */
            moveFailed?: number;
            target: components["schemas"]["UploadTarget"];
        };
        UploadTarget: {
            /** @description True for the default <data dir>/uploads library */
            isDefault: boolean;
            /** @description Empty until the default library is created by the first upload */
            libraryId: string;
            name: string;
            /** @description Only shown to admins */
            path?: string;
        };
        User: {
            id: string;
            name: string;
            /** @enum {string} */
            role: "admin" | "member";
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    aiChat: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIChatInputBody"];
            };
        };
        responses: {
            /** @description Event stream */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/event-stream": string;
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    getAISettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AISettings"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    saveAISettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AISettingsInputBody"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AISettings"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    deleteAISettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description No Content */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    testAI: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AITestInputBody"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AITestOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    listAnnotations: {
        parameters: {
            query?: {
                bookId?: string;
                kind?: "highlight" | "note" | "ai";
                q?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AnnotationsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    deleteAnnotation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description No Content */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    updateAnnotation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AnnotationPatch"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Annotation"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    exportAnnotations: {
        parameters: {
            query?: {
                /** @description Export one book; empty for all books */
                bookId?: string;
                /** @description Language of the headings */
                lang?: "zh-CN" | "en";
                /** @description Minutes east of UTC for the dates (JS: -getTimezoneOffset()) */
                tzOffset?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Markdown document */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/markdown": string;
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    login: {
        parameters: {
            query?: never;
            header?: {
                "User-Agent"?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["LoginRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    "Set-Cookie"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    logout: {
        parameters: {
            query?: never;
            header?: {
                Authorization?: string;
            };
            path?: never;
            cookie?: {
                qj_session?: string;
            };
        };
        requestBody?: never;
        responses: {
            /** @description No Content */
            204: {
                headers: {
                    "Set-Cookie"?: string;
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    me: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MeOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    deleteBookmark: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description No Content */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    listBooks: {
        parameters: {
            query?: {
                /** @description Title / author / series substring */
                q?: string;
                type?: "novel" | "pro" | "comic";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BooksOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    getBook: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BookDetail"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    deleteBook: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description No Content */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    updateBook: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateBookRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BookDetail"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    listBookAnnotations: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AnnotationsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    saveAnnotation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AnnotationInput"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Annotation"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    listBookmarks: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BookmarksOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    saveBookmark: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaveBookmarkRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Bookmark"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    getCover: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cover image */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                };
            };
            /** @description Partial content (Range request) */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Not modified */
            304: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Not found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    setCover: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "image/jpeg": string;
            };
        };
        responses: {
            /** @description No Content */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    getBookFile: {
        parameters: {
            query?: {
                /** @description Serve the original file even for TXT */
                original?: boolean;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Book file */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": string;
                };
            };
            /** @description Partial content (Range request) */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Not modified */
            304: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Not found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listPages: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PagesOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    getPage: {
        parameters: {
            query?: {
                /** @description Target width in pixels; 0 for the original */
                w?: number;
            };
            header?: never;
            path: {
                id: string;
                n: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Page image */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                };
            };
            /** @description Partial content (Range request) */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Not modified */
            304: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Not found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProgress: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProgressView"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    saveProgress: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaveProgressRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProgressView"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    matchBooks: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MatchBooksRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BookMatchOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    uploadBook: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "multipart/form-data": {
                    /**
                     * Format: binary
                     * @description The book file. Accepted: .epub .txt .cbz .cbr .cb7 .pdf .mobi .azw3 .fb2 .zip
                     */
                    file: string;
                };
            };
        };
        responses: {
            /** @description Identical content was already on the shelf */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadOutputBody"];
                };
            };
            /** @description Created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadOutputBody"];
                };
            };
        };
    };
    listDirectories: {
        parameters: {
            query?: {
                /** @description Include directories whose name starts with a dot */
                hidden?: boolean;
                /** @description Absolute directory path; empty for the browse root */
                path?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DirListingOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    listGroups: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GroupsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    createGroup: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GroupInput"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GroupsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    deleteGroup: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GroupsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    updateGroup: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GroupPatch"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GroupsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    addGroupBook: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                bookId: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GroupsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    removeGroupBook: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                bookId: string;
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GroupsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    health: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HealthOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    listIdeas: {
        parameters: {
            query?: {
                bookId?: string;
                q?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["IdeasOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    saveIdea: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["IdeaInput"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Idea"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    deleteIdea: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description No Content */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    updateIdea: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["IdeaPatch"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Idea"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    exportIdeas: {
        parameters: {
            query?: {
                /** @description Export one book; empty for all books */
                bookId?: string;
                /** @description Language of the headings */
                lang?: "zh-CN" | "en";
                /** @description Minutes east of UTC for the dates (JS: -getTimezoneOffset()) */
                tzOffset?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Markdown document */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/markdown": string;
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    listLibraries: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LibrariesOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    createLibrary: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateLibraryRequest"];
            };
        };
        responses: {
            /** @description Created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Library"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    deleteLibrary: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description No Content */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    scanLibrary: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Accepted */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Library"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    getPrefs: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PrefsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    savePrefs: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SavePrefsRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PrefsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    getSetupStatus: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SetupStatusOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    setup: {
        parameters: {
            query?: never;
            header?: {
                "User-Agent"?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetupRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    "Set-Cookie"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    getStats: {
        parameters: {
            query?: {
                /** @description The client's local date, YYYY-MM-DD */
                day?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StatsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    syncEvents: {
        parameters: {
            query?: {
                /** @description Cursor the client has; same as Last-Event-ID */
                since?: number;
            };
            header?: {
                "Last-Event-ID"?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description An event stream */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/event-stream": string;
                };
            };
            /** @description Not signed in */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    syncPull: {
        parameters: {
            query?: {
                /** @description This is a further page of a full pull (one that began at 0 or with reset): never reset it */
                full?: boolean;
                limit?: number;
                /** @description The cursor of the last pull; 0 for everything */
                since?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SyncPullOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    syncPush: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SyncPushRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SyncPushOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    getTTSSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TTSSettings"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    saveTTSSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TTSSettingsInputBody"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TTSSettings"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    deleteTTSSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description No Content */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    ttsSpeak: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TTSSpeakInputBody"];
            };
        };
        responses: {
            /** @description Audio */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "audio/mpeg": string;
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    testTTS: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TTSTestInputBody"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TTSTestOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    getUploadSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadSettingsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
    updateUploadSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateUploadSettingsRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadSettingsOutputBody"];
                };
            };
            /** @description Error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["ErrorModel"];
                };
            };
        };
    };
}
