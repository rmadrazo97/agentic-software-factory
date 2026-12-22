import type { StoreQueries } from '@asf/api';
import * as batch from './batch.js'; // AU-12
import * as briefs from './briefs.js';
import type { Db } from './db.js';
import * as fullLine from './full-line.js';
import * as items from './items.js';
import { keyRouteQueries } from './key-route.js';
import { launchQueries } from './launch.js';
import * as log from './log.js';
import * as observation from './observation.js';
import * as raise from './raise.js';
import * as runs from './runs.js';
import * as sandbox from './sandbox.js';
import * as state from './state.js';
import * as steps from './steps.js';
import * as takeover from './takeover.js';

/** Binds every query of the port to one executor (the pool, or a transaction). */
export function bindQueries(db: Db): StoreQueries {
  return {
    getWorkItem: (id) => items.getWorkItem(db, id),
    getWorkItemByKey: (key) => items.getWorkItemByKey(db, key),
    listWorkItems: (f) => items.listWorkItems(db, f),
    listFinishedItems: (f) => items.listFinishedItems(db, f),
    moveItem: (id, m) => db.atomic((t) => items.moveItemIn(t, id, m)),
    setItemRoute: (id, route) => items.setItemRoute(db, id, route),

    insertDraftBrief: (i) => briefs.insertDraftBrief(db, i),
    getBrief: (id) => briefs.getBrief(db, id),
    getLatestBrief: (id) => briefs.getLatestBrief(db, id),
    getAcceptedBrief: (id) => briefs.getAcceptedBrief(db, id),
    mergedUndos: () => briefs.mergedUndos(db),
    acceptBrief: (i) => briefs.acceptBrief(db, i),
    acceptEventBrief: (i) => briefs.acceptEventBrief(db, i),
    listExpiredDrafts: (now) => briefs.listExpiredDrafts(db, now),

    createRetryRun: (i) => runs.createRetryRun(db, i),
    getRun: (id) => runs.getRun(db, id),
    getActiveRun: (id) => runs.getActiveRun(db, id),
    listRuns: (f) => runs.listRuns(db, f),
    claimNextRun: (i) => runs.claimNextRun(db, i),
    setCooldownVersion: (i) => runs.setCooldownVersion(db, i),
    cooldownVersion: (runId) => runs.cooldownVersionOf(db, runId),
    releaseClaim: (runId, workerId, holdUntil) => runs.releaseClaim(db, runId, workerId, holdUntil),
    releaseClaims: (workerId) => runs.releaseClaims(db, workerId),
    moveRun: (id, m) => db.atomic((t) => runs.moveRunIn(t, id, m)),
    lockRun: (id) => runs.lockRunRow(db, id),
    updateRun: (id, patch) => runs.updateRun(db, id, patch),
    countRunsStartedSince: (since) => runs.countRunsStartedSince(db, since),
    countOpenRunPrs: (lane) => runs.countOpenRunPrs(db, lane),
    failInterrupted: (actor) =>
      db.atomic(async (t) => {
        await steps.failRunningSteps(t, actor);
        return runs.failRunningRuns(t, actor);
      }),

    startStep: (i) => steps.startStep(db, i),
    finishStep: (id, end, actor) => steps.finishStep(db, id, end, actor),
    failOrphanStep: (id, actor, capMs) => steps.failOrphanStep(db, id, actor, capMs),
    touchStep: (id) => steps.touchStep(db, id),
    setStepCommit: (id, sha) => steps.setStepCommit(db, id, sha),
    recordPushedCommit: (runId, stepId, sha) => steps.recordPushedCommit(db, runId, stepId, sha),
    setStepReport: (i) => steps.setStepReport(db, i),
    listStepReports: (runId) => steps.listStepReports(db, runId),
    listAppStepReports: (app, o) => steps.listAppStepReports(db, app, o),
    appStepStats: (app, o) => steps.appStepStats(db, app, o),
    getStep: (id) => steps.getStep(db, id),
    listSteps: (f) => steps.listSteps(db, f),
    reportedCostByItem: (ids) => steps.reportedCostByItem(db, ids),
    getRunningStep: () => steps.getRunningStep(db),
    getRunningSteps: () => steps.getRunningSteps(db),
    findRunningStepByTokenHash: (hash) => steps.findRunningStepByTokenHash(db, hash),
    listSessionVerifySteps: (workItemId, commitSha) => steps.listSessionVerifySteps(db, workItemId, commitSha),
    countSessionVerifyStepsSince: (since) => steps.countSessionVerifyStepsSince(db, since),

    putText: (kind, body, expiresAt) => state.putText(db, kind, body, expiresAt),
    getText: (id) => state.getText(db, id),
    deleteExpiredTexts: (now) => state.deleteExpiredTexts(db, now),

    getFactoryState: () => state.getFactoryState(db),
    setPaused: (i) => state.setPaused(db, i),
    setApplied: (i) => state.setApplied(db, i),
    setLastFailed: (i) => state.setLastFailed(db, i),
    // plan-ofs WP6b: the applied tree's format and code half (OFS applies only).
    getFactoryFormat: () => state.getFactoryFormat(db),
    setAppliedOfs: (i) => state.setAppliedOfs(db, i),
    reconcilePause: (i, actor) => state.reconcilePause(db, i, actor),
    getPausePrs: () => state.getPausePrs(db),
    updatePausePrs: (update) => state.updatePausePrs(db, update),

    parkRun: (i) => fullLine.parkRun(db, i),
    blockRun: (i) => fullLine.blockRun(db, i),
    answerRun: (i) => fullLine.answerRun(db, i),
    resumeWithBrief: (i) => fullLine.resumeWithBrief(db, i),
    requeueRun: (i) => fullLine.requeueRun(db, i),
    createOnboardItem: (i) => fullLine.createOnboardItem(db, i),
    createChildItems: (i) => fullLine.createChildItems(db, i),
    recordTakeover: (i) => takeover.recordTakeover(db, i),
    findTakeover: (i) => takeover.findTakeover(db, i),

    getAppCheck: (app, name, tree) => state.getAppCheck(db, app, name, tree),
    putAppCheck: (c) => state.putAppCheck(db, c),

    // v0.4 (plan-v0.4 §4): export, retention, digest.
    exportBatch: (i) => observation.exportBatch(db, i),
    advanceExportCursor: (to) => observation.advanceExportCursor(db, to),
    exportBacklog: () => observation.exportBacklog(db),
    opaqueId: (i) => observation.opaqueId(db, i),
    redactBriefs: (i) => observation.redactBriefs(db, i),
    pruneLog: () => observation.pruneLog(db),
    digestRows: (i) => observation.digestRows(db, i),
    digestRefusals: (i) => observation.digestRefusals(db, i),
    claimDigestPost: (i) => observation.claimDigestPost(db, i),

    // v0.5 (plan-v0.5 §3.1 to §3.3, 3.6): raise and the auto-merge report.
    admitRaise: (i) => raise.admitRaise(db, i),
    pendingEvidence: (limit) => raise.pendingEvidence(db, limit),
    raisedTriageText: (itemId) => raise.raisedTriageText(db, itemId),
    evidenceInterrupted: (itemId) => raise.evidenceInterrupted(db, itemId),
    setEvidence: (itemId, state) => raise.setEvidence(db, itemId, state),
    closeRaised: (i) => raise.closeRaised(db, i),
    expireRaised: (i) => raise.expireRaised(db, i),
    raisedItems: () => raise.raisedItems(db),
    setAutoMergeReport: (runId, report, actor) => raise.setAutoMergeReport(db, runId, report, actor),

    // v0.6 (plan-v0.6 §5, §6): sandbox and egress.
    setStepSandbox: (stepId, sb) => sandbox.setStepSandbox(db, stepId, sb),
    addDenials: (runId, rows, actor) => sandbox.addDenials(db, runId, rows, actor),
    liveSteps: () => sandbox.liveSteps(db),
    deniedDigestRows: (i) => sandbox.deniedDigestRows(db, i),

    // v0.7 (plan-v0.7 §5, §6): the meter, the month, the budget queue, leases.
    ...keyRouteQueries(db),

    appendLog: (entry) => log.appendLog(db, entry),
    listLog: (f) => log.listLog(db, f),
    latestItemLog: (f) => items.latestItemLog(db, f), // GH-136
    latestRunLog: (f) => items.latestRunLog(db, f), // GH-144
    // AU-12 (#22): the digest's batched reads.
    getRuns: (ids) => batch.getRuns(db, ids),
    getWorkItems: (ids) => batch.getWorkItems(db, ids),
    listLogMany: (f) => batch.listLogMany(db, f),
    recentLog: (f) => log.recentLog(db, f), // SA-4

    // v0.8 (V8-0): placeholders until V8-1 (`launch.ts`).
    ...launchQueries(db),
  };
}
