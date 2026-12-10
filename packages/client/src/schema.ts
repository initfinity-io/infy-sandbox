// Generated from openapi.json by `pnpm --filter @initfinity/client generate`. Do not edit by hand.
export interface paths {
    "/api/cli/v1/auth/device": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start a device login (RFC 8628)
         * @description Needs no credential. Show `user_code` to the person, open `verification_uri_complete`, then poll `/auth/token`. Limited to 20 per 10 minutes per address.
         */
        post: operations["startDeviceLogin"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/auth/token": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Exchange an approved device code for a token
         * @description Poll no faster than `interval`. While waiting the answer is 400 `authorization_pending`; faster polling earns `slow_down` and a longer `interval`. The token is returned once. Other errors: `expired_token`, `access_denied`, `invalid_grant`, `invalid_request`.
         */
        post: operations["pollDeviceLogin"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/backups": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List your cloud backups
         * @description Newest first, with the space used and the allowance. Backups are zips of the web app file system; restoring one stays in the web app. Not available to a token limited to specific flows (`flow_not_allowed`) or bound to an organization (`org_not_supported`).
         */
        get: operations["listBackups"];
        put?: never;
        /**
         * Register an uploaded backup
         * @description Step two of an upload. The size is read from storage. Needs a Pro or Team plan (`plan_required`).
         */
        post: operations["registerBackup"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/backups/uploads": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Get a short-lived address to upload a backup to
         * @description Step one of an upload: PUT the file to `uploadUrl` (no token on that request), then register it with `registerBackup`. The address works for `expiresIn` seconds. Needs a Pro or Team plan (`plan_required`).
         */
        post: operations["startBackupUpload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/credentials": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List your stored credentials (names and ids only)
         * @description No route returns a credential value. A token limited to specific flows gets 403 `flow_not_allowed`.
         */
        get: operations["listCredentials"];
        put?: never;
        /**
         * Store a new credential
         * @description The server mints the id; reference it from a flow's credential field. The value is encrypted at rest, up to 8 KB, and is never returned. Not retried automatically by the CLI. At most 200 per account (409 `credential_limit_reached`).
         */
        post: operations["createCredential"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/credentials/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Replace a credential's value, name or provider
         * @description The id stays the same, so flows that reference it keep working. Send at least one of `value`, `name`, `provider`.
         */
        put: operations["replaceCredential"];
        post?: never;
        /**
         * Delete a credential
         * @description Refused with 409 `credential_in_use` while a live flow references it; pass `force=true` to delete anyway.
         */
        delete: operations["deleteCredential"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List your flows, newest first
         * @description Pass `nextCursor` from one page as `cursor` for the next. A token limited to named flows sees only those.
         */
        get: operations["listFlows"];
        put?: never;
        /**
         * Create a flow (switched off)
         * @description New flows are always created disabled; going live is a separate `deploy` call. Honors `Idempotency-Key`. Not available to tokens limited to named flows.
         */
        post: operations["createFlow"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get one flow with its definition
         * @description Sends an `ETag`; `If-None-Match` with it returns 304.
         */
        get: operations["getFlow"];
        /**
         * Replace a flow's definition or name
         * @description `If-Match` is required and must be the etag you last read, so a newer change is not overwritten (412 with the current etag in `details.currentEtag`). Changing a live flow also needs the `flows:deploy` scope. `enabled` cannot be set here.
         */
        put: operations["updateFlow"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows/{id}/deploy": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Switch a flow on
         * @description With `If-Match`, only if the flow still has the definition you pushed (412 otherwise). 422 `deploy_blocked` when the flow cannot go live as it is (slot limit, missing credentials, unsafe code, cron interval).
         */
        post: operations["deployFlow"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows/{id}/executions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List recent runs of a flow */
        get: operations["listExecutions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows/{id}/executions/{executionId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get one run with its result
         * @description Statuses seen while a run progresses: `queued`, `running`, `waiting`, then `completed` or `failed`. `result` is clipped at 512 KB (`resultTruncated`).
         */
        get: operations["getExecution"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows/{id}/publish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Put a snapshot of a flow on a public page
         * @description Publishes the stored flow (the definition is read on the server) at `/f/<your-subdomain>/<slug>`. Anyone can then view and fork it. Publishing the same slug again replaces the page and sends it back to review. Refused with 422 `publish_blocked` for a flow with a plaintext secret, a flow owned by an organization, a missing subdomain or the published-page limit.
         */
        post: operations["publishFlow"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows/{id}/run": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start a run of a flow (live, or switched off with draft)
         * @description Returns 202 as soon as the run is queued; poll `getExecution`. Counts against the owner's monthly run quota. A repeat with the same `Idempotency-Key` replays the first response without starting another run (`Idempotent-Replayed: true`).
         */
        post: operations["runFlow"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows/{id}/undeploy": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Switch a flow off */
        post: operations["undeployFlow"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows/{id}/versions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List saved versions of a flow */
        get: operations["listFlowVersions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows/{id}/versions/{versionId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get one saved version with its definition */
        get: operations["getFlowVersion"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/flows/{id}/versions/{versionId}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Put an earlier version back
         * @description An ordinary edit: `If-Match` is required, a live flow also needs `flows:deploy`, the definition is revalidated against your current plan, and the version it replaces stays in the history, so a restore can be undone. `enabled` is unchanged.
         */
        post: operations["restoreFlowVersion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/handoffs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Park an encoded flow so the web app can open it
         * @description Used by `initfinity open` for flows too large for a URL fragment. `payload` is the flow as base64url text; the server stores it opaquely for 5 minutes and the web app, signed in to the same account, reads it once at `#open=h.<id>` and asks before saving anything. At most 30 per account per 10 minutes.
         */
        post: operations["createHandoff"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/handoffs/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Collect a handoff (once)
         * @description Meant for the web app, which calls it with the signed-in session. Returns the payload and deletes it. Another account's handoff is 403 and stays in place until it expires.
         */
        get: operations["takeHandoff"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/llm/chat/completions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Chat completion on your account's AI allowance
         * @description OpenAI-compatible: send `messages` (and optionally `model`, `tools`, `temperature`, `max_tokens`) and read `choices`. The same service the editor uses, so the same guard, plan limits, fair-use cap and moderation apply, and the usage is billed to the token's account. `model` is a preference; the service picks a route. Refusals use the service's own error body, `{ error, code }`, with the HTTP status (429 `quota_exceeded` or `fair_use_reached`, 503 `ai_disabled`, 403 `ai_blocked`).
         */
        post: operations["chatCompletions"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/orgs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the organizations you belong to
         * @description Names, your own role and the plan. `current` marks the organization this token is bound to, if any; a token's organization is fixed when it is issued, so nothing here changes it.
         */
        get: operations["listOrgs"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/plugins/{name}/versions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Upload a plugin package to the catalog
         * @description The `.ifp` package (base64) is checked, scanned and stored. The response `status` is `approved` (scanned clean and signed), or `pending` (a person reviews it before it is signed). A version the scan blocks is 422 `publish_blocked` with `details.blocked`. 403 `terms_required` until the author has accepted the developer terms (`details.version`); 403 `plugin_not_allowed` for a reserved name or a plugin another account owns; 409 `version_exists`. At most 10 per account per hour.
         */
        post: operations["publishPluginVersion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/plugins/{name}/versions/{version}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Review status of one of your plugin versions
         * @description Only the plugin's author sees this; anyone else gets 404. Includes versions still waiting for review.
         */
        get: operations["getPluginVersionStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/plugins/{name}/withdraw": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Hide one of your plugins from the catalog
         * @description Hides every version: the catalog stops offering the plugin and no updates ship. Users who installed it keep working copies. Publishing a new version makes the plugin visible again. Only the plugin's author; anyone else gets 404.
         */
        post: operations["withdrawPlugin"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/plugins/terms": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The plugin developer terms and their current version
         * @description Publishing needs the author to have accepted this version. Send it as `acceptTerms` with a publish to accept.
         */
        get: operations["getPluginTerms"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/published": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List your published pages
         * @description Newest edit first. A token limited to specific flows gets 403 `flow_not_allowed`, because a page is not tied to a flow. `reviewed` is true once an admin approved the page for search engines; `url` is null until a subdomain is set.
         */
        get: operations["listPublished"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/published/{slug}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Take a public page down */
        delete: operations["unpublishFlow"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Run a flow definition that is not saved
         * @description Runs the definition once as a draft: same checks, sandbox and quotas as `runFlow`, no flow is created in your list, nothing is enabled and no schedules are made. It uses your real hosted credentials and makes real outbound calls. The definition is kept in a hidden row so the run can be read back with `getExecution` under the returned `flowId`; both are deleted after 24 hours (`expiresAt`). At most 20 are kept at once (`scratch_limit_reached`). A token limited to specific flows is refused (`flow_not_allowed`). A repeat with the same `Idempotency-Key` replays the first response.
         */
        post: operations["runInline"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/schedules": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the schedules your live flows will run on
         * @description These are the schedules the platform really fires, soonest first: one per interval node in a flow that is switched on. A flow that is off has none. Schedules cannot be edited here; change the interval node in the flow. Pass `flow` to see one flow's.
         */
        get: operations["listSchedules"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/token/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Revoke the token making this request
         * @description A token can end only itself; it cannot revoke other tokens. Used when a client replaces its sign-in or signs out. The token stops working at once.
         */
        post: operations["revokeOwnToken"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/usage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Flow runs and outbound requests used this month */
        get: operations["getUsage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/cli/v1/whoami": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Show the account and token behind this request */
        get: operations["whoami"];
        put?: never;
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
        Backup: {
            /** Format: date-time */
            createdAt: string;
            /** Format: uuid */
            id: string;
            name: string;
            size: number;
        };
        Credential: {
            /** Format: date-time */
            createdAt: string;
            /** @description The id flows reference, `cred_<uuid>` */
            id: string;
            name: string | null;
            provider: string | null;
            /** Format: date-time */
            updatedAt: string;
        };
        Error: {
            error: {
                code: components["schemas"]["ErrorCode"];
                details?: {
                    [key: string]: unknown;
                };
                message: string;
            };
        };
        /** @enum {string} */
        ErrorCode: "unauthorized" | "route_not_permitted" | "scope_missing" | "flow_not_allowed" | "credential_not_allowed" | "invalid_request" | "not_found" | "too_large" | "flow_limit_reached" | "scratch_limit_reached" | "precondition_required" | "precondition_failed" | "deploy_blocked" | "org_not_supported" | "publish_blocked" | "credential_in_use" | "credential_limit_reached" | "plan_required" | "backup_quota_exceeded" | "flow_not_live" | "idempotency_key_reused" | "idempotency_in_progress" | "rate_limited" | "run_failed" | "unavailable" | "terms_required" | "plugin_not_allowed" | "version_exists";
        Execution: {
            /** Format: date-time */
            createdAt: string;
            /** @description A draft run (started with `draft: true`) */
            draft: boolean;
            durationMs: number | null;
            error: string | null;
            /** Format: uuid */
            id: string;
            result: string | null;
            resultTruncated: boolean;
            status: string;
            /** Format: date-time */
            updatedAt: string;
        };
        ExecutionSummary: {
            /** Format: date-time */
            createdAt: string;
            /** @description A draft run (started with `draft: true`) */
            draft: boolean;
            durationMs: number | null;
            error: string | null;
            /** Format: uuid */
            id: string;
            status: string;
            /** Format: date-time */
            updatedAt: string;
        };
        Flow: {
            /** Format: date-time */
            createdAt: string;
            /** @description JSON text */
            definition: string;
            enabled: boolean;
            etag: string;
            /** Format: uuid */
            id: string;
            name: string;
            /** Format: date-time */
            updatedAt: string;
        };
        FlowSummary: {
            bytes: number;
            /** Format: date-time */
            createdAt: string;
            enabled: boolean;
            /** Format: uuid */
            id: string;
            name: string;
            /** Format: date-time */
            updatedAt: string;
        };
        FlowVersion: {
            /** Format: date-time */
            createdAt: string;
            definition: string;
            etag: string;
            /** Format: uuid */
            id: string;
            name: string;
        };
        FlowVersionSummary: {
            bytes: number;
            /** Format: date-time */
            createdAt: string;
            etag: string;
            /** Format: uuid */
            id: string;
            name: string;
        };
        FlowWriteResult: {
            /** Format: date-time */
            createdAt?: string;
            enabled: boolean;
            etag: string;
            /** Format: uuid */
            id: string;
            name: string;
            /** Format: date-time */
            updatedAt: string;
        };
        OAuthError: {
            error: string;
            error_description?: string;
            interval?: number;
        };
        Org: {
            current: boolean;
            id: string;
            name: string;
            plan: string | null;
            /** @description Your role in the organization (owner, admin, member) */
            role: string;
            slug: string | null;
        };
        PluginScan: {
            blocked: string[];
            notes: string[];
            review: string[];
        };
        PublishedPage: {
            description: string | null;
            reviewed: boolean;
            slug: string;
            /** @enum {string} */
            status: "public" | "unlisted" | "admin_hidden";
            title: string;
            /** Format: date-time */
            updatedAt: string;
            url: string | null;
        };
        Schedule: {
            /** @description Five-field cron expression, evaluated in UTC */
            cron: string;
            enabled: boolean;
            /** Format: uuid */
            flowId: string;
            flowName: string;
            lastRunAt: string | null;
            /** Format: date-time */
            nextRunAt: string;
            /** @description The interval node the schedule belongs to */
            nodeId: string;
        };
        /** @enum {string} */
        Scope: "account:read" | "ai:use" | "flows:read" | "flows:write" | "flows:deploy" | "flows:run" | "flows:publish" | "plugins:publish" | "executions:read" | "credentials:manage" | "credentials:use" | "backups:manage";
        Usage: {
            limit: number;
            outbound: {
                limit: number;
                used: number | null;
            };
            /** @enum {string} */
            plan: "free" | "pro" | "team";
            /** Format: date-time */
            resetAt: string;
            used: number | null;
        };
        Whoami: {
            /** @enum {string} */
            auth: "token" | "session";
            email: string;
            organizationId: string | null;
            /** @enum {string} */
            plan: "free" | "pro" | "team";
            token?: {
                /** @description Credentials credentials:use and credentials:manage cover; empty means every credential */
                credentialIds: string[];
                /** @description Empty means every flow */
                flowIds: string[];
                id: string;
                scopes: components["schemas"]["Scope"][];
            };
            userId: string;
        };
    };
    responses: {
        /** @description `backup_quota_exceeded`: the file would go over the backup allowance (`details.limit`) */
        BackupConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `invalid_request`; `details.field` names the bad input */
        BadRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `flow_limit_reached` or `scratch_limit_reached` */
        Conflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `credential_in_use` (live flows use it; `details.flows` names up to 10; retry with `force=true`) or `credential_limit_reached` */
        CredentialConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `deploy_blocked` */
        DeployBlocked: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Error */
        Error: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `flow_not_live`: deploy the flow first */
        FlowNotLive: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `scope_missing`, `route_not_permitted`, `flow_not_allowed`, `credential_not_allowed`, `terms_required` or `plugin_not_allowed` */
        Forbidden: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `idempotency_key_reused`: the key belongs to a different request */
        IdempotencyReused: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `not_found`. A flow that is not yours looks the same. */
        NotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description The etag matches `If-None-Match` */
        NotModified: {
            headers: {
                [name: string]: unknown;
            };
            content?: never;
        };
        /** @description `version_exists`: publish a new version number */
        PluginConflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `precondition_failed`: the flow changed since your etag. The current one is in the `ETag` header and `details.currentEtag`. */
        PreconditionFailed: {
            headers: {
                /** @description The current etag of the flow definition */
                ETag?: string;
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `precondition_required`: send `If-Match` */
        PreconditionRequired: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `publish_blocked`: the flow cannot be published as it is; `details.reason` says why */
        PublishBlocked: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `rate_limited` */
        RateLimited: {
            headers: {
                "Retry-After"?: number;
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `run_failed`: the run could not be started */
        RunFailed: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `too_large` */
        TooLarge: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Missing, invalid, expired or revoked token (`unauthorized`) */
        Unauthorized: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description `unavailable`: hosted flows are off or the queue is down */
        Unavailable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
    };
    parameters: {
        CredentialId: string;
        ExecutionId: string;
        FlowId: string;
        /** @description 1 to 128 characters: letters, digits and . _ : - . Kept 24 hours; only successful responses are replayed. */
        IdempotencyKey: string;
        /** @description The etag you last read, quotes included */
        IfMatch: string;
        /** @description The etag you last read, quotes included. When sent, the call only succeeds if the flow still has it. */
        IfMatchOptional: string;
        PublishedSlug: string;
        VersionId: string;
    };
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    startDeviceLogin: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    client_name?: string;
                    hostname?: string;
                    organization?: string;
                    scopes?: components["schemas"]["Scope"][];
                };
            };
        };
        responses: {
            /** @description Login started */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        device_code: string;
                        expires_in: number;
                        interval: number;
                        user_code: string;
                        /** Format: uri */
                        verification_uri: string;
                        /** Format: uri */
                        verification_uri_complete: string;
                    };
                };
            };
            /** @description Unknown scope */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OAuthError"];
                };
            };
            /** @description Too many attempts from this address */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OAuthError"];
                };
            };
        };
    };
    pollDeviceLogin: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    device_code: string;
                    /** @constant */
                    grant_type: "urn:ietf:params:oauth:grant-type:device_code";
                };
            };
        };
        responses: {
            /** @description Approved */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        access_token: string;
                        credential_ids: string[];
                        /** Format: date-time */
                        expires_at: string;
                        organization_id: string | null;
                        scopes: components["schemas"]["Scope"][];
                        /** @constant */
                        token_type: "bearer";
                    };
                };
            };
            /** @description Not ready or refused */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OAuthError"];
                };
            };
        };
    };
    listBackups: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Backups */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        backups: components["schemas"]["Backup"][];
                        quotaBytes: number;
                        usedBytes: number;
                    };
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    registerBackup: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    key: string;
                    name: string;
                };
            };
        };
        responses: {
            /** @description Registered */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Backup"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            409: components["responses"]["BackupConflict"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    startBackupUpload: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    name: string;
                    size: number;
                };
            };
        };
        responses: {
            /** @description Upload address */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        expiresIn: number;
                        key: string;
                        name: string;
                        uploadUrl: string;
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            409: components["responses"]["BackupConflict"];
            413: components["responses"]["TooLarge"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    listCredentials: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Credentials, newest first */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        credentials: components["schemas"]["Credential"][];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    createCredential: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    name: string;
                    provider?: string;
                    /** @description The secret. Write-only. */
                    value: string;
                };
            };
        };
        responses: {
            /** @description Stored */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Credential"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            409: components["responses"]["CredentialConflict"];
            413: components["responses"]["TooLarge"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    replaceCredential: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["parameters"]["CredentialId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    name?: string;
                    provider?: string;
                    /** @description The new secret. Write-only. */
                    value?: string;
                };
            };
        };
        responses: {
            /** @description Updated */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Credential"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            413: components["responses"]["TooLarge"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    deleteCredential: {
        parameters: {
            query?: {
                force?: boolean;
            };
            header?: never;
            path: {
                id: components["parameters"]["CredentialId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** @constant */
                        deleted: true;
                        id: string;
                    };
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["CredentialConflict"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    listFlows: {
        parameters: {
            query?: {
                cursor?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page of flows */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        flows: components["schemas"]["FlowSummary"][];
                        nextCursor: string | null;
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    createFlow: {
        parameters: {
            query?: never;
            header?: {
                /** @description 1 to 128 characters: letters, digits and . _ : - . Kept 24 hours; only successful responses are replayed. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** @description The flow as a JSON string with a `nodes` list */
                    definition: string;
                    name: string;
                };
            };
        };
        responses: {
            /** @description Created */
            201: {
                headers: {
                    /** @description The current etag of the flow definition */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FlowWriteResult"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            409: components["responses"]["Conflict"];
            413: components["responses"]["TooLarge"];
            422: components["responses"]["IdempotencyReused"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    getFlow: {
        parameters: {
            query?: never;
            header?: {
                "If-None-Match"?: string;
            };
            path: {
                id: components["parameters"]["FlowId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The flow */
            200: {
                headers: {
                    /** @description The current etag of the flow definition */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Flow"];
                };
            };
            304: components["responses"]["NotModified"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    updateFlow: {
        parameters: {
            query?: never;
            header: {
                /** @description The etag you last read, quotes included */
                "If-Match": components["parameters"]["IfMatch"];
            };
            path: {
                id: components["parameters"]["FlowId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    definition?: string;
                    name?: string;
                };
            };
        };
        responses: {
            /** @description Updated */
            200: {
                headers: {
                    /** @description The current etag of the flow definition */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FlowWriteResult"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            412: components["responses"]["PreconditionFailed"];
            413: components["responses"]["TooLarge"];
            428: components["responses"]["PreconditionRequired"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    deployFlow: {
        parameters: {
            query?: never;
            header?: {
                /** @description The etag you last read, quotes included. When sent, the call only succeeds if the flow still has it. */
                "If-Match"?: components["parameters"]["IfMatchOptional"];
            };
            path: {
                id: components["parameters"]["FlowId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The flow is live */
            200: {
                headers: {
                    /** @description The current etag of the flow definition */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FlowWriteResult"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            412: components["responses"]["PreconditionFailed"];
            422: components["responses"]["DeployBlocked"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    listExecutions: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path: {
                id: components["parameters"]["FlowId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Runs, newest first */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        executions: components["schemas"]["ExecutionSummary"][];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    getExecution: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                executionId: components["parameters"]["ExecutionId"];
                id: components["parameters"]["FlowId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The run */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Execution"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    publishFlow: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["parameters"]["FlowId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    description?: string;
                    /** @description 3 to 30 lowercase letters, numbers or hyphens */
                    slug: string;
                    /** @description Defaults to the flow name */
                    title?: string;
                };
            };
        };
        responses: {
            /** @description Published */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        slug: string;
                        title: string;
                        /** @description Path of the public page */
                        url: string;
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            422: components["responses"]["PublishBlocked"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    runFlow: {
        parameters: {
            query?: never;
            header?: {
                /** @description 1 to 128 characters: letters, digits and . _ : - . Kept 24 hours; only successful responses are replayed. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                id: components["parameters"]["FlowId"];
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    /** @description Run although the flow is switched off. Uses real credentials and counts against the quota; never enables the flow or creates schedules */
                    draft?: boolean;
                    /** @description Trigger input, up to 64 KB */
                    payload?: {
                        [key: string]: unknown;
                    };
                    /** @description A node id or label to start from */
                    target?: string;
                };
            };
        };
        responses: {
            /** @description Queued */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        executionId: string;
                        /** @constant */
                        status: "queued";
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["FlowNotLive"];
            413: components["responses"]["TooLarge"];
            422: components["responses"]["IdempotencyReused"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["RunFailed"];
            503: components["responses"]["Unavailable"];
        };
    };
    undeployFlow: {
        parameters: {
            query?: never;
            header?: {
                /** @description The etag you last read, quotes included. When sent, the call only succeeds if the flow still has it. */
                "If-Match"?: components["parameters"]["IfMatchOptional"];
            };
            path: {
                id: components["parameters"]["FlowId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The flow is off */
            200: {
                headers: {
                    /** @description The current etag of the flow definition */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FlowWriteResult"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            412: components["responses"]["PreconditionFailed"];
            422: components["responses"]["DeployBlocked"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    listFlowVersions: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path: {
                id: components["parameters"]["FlowId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Versions, newest first */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        versions: components["schemas"]["FlowVersionSummary"][];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    getFlowVersion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: components["parameters"]["FlowId"];
                versionId: components["parameters"]["VersionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The version */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FlowVersion"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    restoreFlowVersion: {
        parameters: {
            query?: never;
            header: {
                /** @description The etag you last read, quotes included */
                "If-Match": components["parameters"]["IfMatch"];
            };
            path: {
                id: components["parameters"]["FlowId"];
                versionId: components["parameters"]["VersionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Restored */
            200: {
                headers: {
                    /** @description The current etag of the flow definition */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FlowWriteResult"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            412: components["responses"]["PreconditionFailed"];
            428: components["responses"]["PreconditionRequired"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    createHandoff: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    payload: string;
                };
            };
        };
        responses: {
            /** @description Stored */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: date-time */
                        expiresAt: string;
                        id: string;
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            413: components["responses"]["TooLarge"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    takeHandoff: {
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
            /** @description The stored payload */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        payload: string;
                    };
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    chatCompletions: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    messages: Record<string, never>[];
                    model?: string;
                } & {
                    [key: string]: unknown;
                };
            };
        };
        responses: {
            /** @description The completion */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    listOrgs: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organizations */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        orgs: components["schemas"]["Org"][];
                    };
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    publishPluginVersion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** @description The terms version the author accepts */
                    acceptTerms?: string;
                    /** @description The .ifp file, base64 */
                    package: string;
                };
            };
        };
        responses: {
            /** @description Stored */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        name: string;
                        scan: components["schemas"]["PluginScan"];
                        /** @enum {string} */
                        status: "pending" | "approved";
                        version: string;
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            409: components["responses"]["PluginConflict"];
            413: components["responses"]["TooLarge"];
            422: components["responses"]["PublishBlocked"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    getPluginVersionStatus: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
                version: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The version */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: date-time */
                        createdAt: string;
                        name: string;
                        reviewNote: string | null;
                        scan: components["schemas"]["PluginScan"];
                        /** @enum {string} */
                        status: "pending" | "approved" | "rejected";
                        version: string;
                    };
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    withdrawPlugin: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Hidden */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        hidden: number;
                        name: string;
                    };
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    getPluginTerms: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The terms */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        text: string;
                        version: string;
                    };
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    listPublished: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pages */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        pages: components["schemas"]["PublishedPage"][];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    unpublishFlow: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                slug: components["parameters"]["PublishedSlug"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The page is gone */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        slug: string;
                        /** @constant */
                        unpublished: true;
                    };
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    runInline: {
        parameters: {
            query?: never;
            header?: {
                /** @description 1 to 128 characters: letters, digits and . _ : - . Kept 24 hours; only successful responses are replayed. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** @description The flow as a JSON string, up to 512 KB */
                    definition: string;
                    name?: string;
                    /** @description Trigger input, up to 64 KB */
                    payload?: {
                        [key: string]: unknown;
                    };
                    /** @description A node id or label to start from */
                    target?: string;
                };
            };
        };
        responses: {
            /** @description Queued */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        executionId: string;
                        /** Format: date-time */
                        expiresAt: string;
                        /** Format: uuid */
                        flowId: string;
                        /** @constant */
                        status: "queued";
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            409: components["responses"]["Conflict"];
            413: components["responses"]["TooLarge"];
            422: components["responses"]["IdempotencyReused"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["RunFailed"];
            503: components["responses"]["Unavailable"];
        };
    };
    listSchedules: {
        parameters: {
            query?: {
                flow?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Schedules, soonest first */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        schedules: components["schemas"]["Schedule"][];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    revokeOwnToken: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Revoked */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** @constant */
                        revoked: true;
                    };
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    getUsage: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Usage against the plan limits */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Usage"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
    whoami: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The caller */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Whoami"];
                };
            };
            401: components["responses"]["Unauthorized"];
            403: components["responses"]["Forbidden"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["Unavailable"];
        };
    };
}
