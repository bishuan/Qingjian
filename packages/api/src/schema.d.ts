// Generated from openapi.json by scripts/generate.mjs — do not edit.
export interface paths {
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
         * @description Last writer wins on `updatedAt` (client clock, unix ms). A stale update is ignored and the stored position is returned, so the client can offer to jump. `readSeconds` adds reading time to `day` (the client's local date).
         */
        put: operations["saveProgress"];
        post?: never;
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
         * @description `libraryId` empty restores the default `<data dir>/uploads` library. The library directory must be writable.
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
            id: string;
            lang: string;
            /** Format: int64 */
            pageCount: number;
            progress?: components["schemas"]["ProgressView"];
            series: string;
            title: string;
            /** @enum {string} */
            type: "novel" | "pro" | "comic";
            /** @description In the uploads library: deleting the book also deletes its file */
            uploaded: boolean;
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
            id: string;
            lang: string;
            libraryId: string;
            /** Format: int64 */
            pageCount: number;
            progress?: components["schemas"]["ProgressView"];
            publisher: string;
            series: string;
            /** Format: int64 */
            size: number;
            subjects: string[];
            title: string;
            /** @enum {string} */
            type: "novel" | "pro" | "comic";
            /** @description In the uploads library: deleting the book also deletes its file */
            uploaded: boolean;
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
            /** Format: int64 */
            weekMinutes: number;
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
