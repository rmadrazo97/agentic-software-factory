import type { StoreQueries } from '@asf/api';
import * as briefs from './briefs.js';
import type { Db } from './db.js';
import { StoreNotBuilt } from './errors.js';
import * as fullLine from './full-line.js';
import * as items from './items.js';
import * as log from './log.js';
import * as runs from './runs.js';
import * as state from './state.js';
import * as steps from './steps.js';
import * as takeover from './takeover.js';

/** Binds every query of the port to one executor (the pool, or a transaction). */
export function bindQueries(db: Db): StoreQueries {
  return {
    createWorkItem: (i) => items.createWorkItem(db, i),
    getWorkItem: (id) => items.getWorkItem(db, id),
    getWorkItemByKey: (key) => items.getWorkItemByKey(db, key),
    listWorkItems: (f) => items.listWorkItems(db, f),
    moveItem: (id, m) => db.atomic((t) => items.moveItemIn(t, id, m)),
    setItemRoute: (id, route) => items.setItemRoute(db, id, route),

    insertDraftBrief: (i) => briefs.insertDraftBrief(db, i),
    getBrief: (id) => briefs.getBrief(db, id),
    getLatestBrief: (id) => briefs.getLatestBrief(db, id),
    getAcceptedBrief: (id) => briefs.getAcceptedBrief(db, id),
    acceptBrief: (i) => briefs.acceptBrief(db, i),
    listExpiredDrafts: (now) => briefs.listExpiredDrafts(db, now),

    createRetryRun: (i) => runs.createRetryRun(db, i),
    getRun: (id) => runs.getRun(db, id),
    getActiveRun: (id) => runs.getActiveRun(db, id),
    listRuns: (f) => runs.listRuns(db, f),
    claimNextRun: (i) => runs.claimNextRun(db, i),
    releaseClaim: (runId, workerId) => runs.releaseClaim(db, runId, workerId),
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
    getStep: (id) => steps.getStep(db, id),
    listSteps: (f) => steps.listSteps(db, f),
    getRunningStep: () => steps.getRunningStep(db),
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

    parkRun: (i) => fullLine.parkRun(db, i),
    answerRun: (i) => fullLine.answerRun(db, i),
    resumeWithBrief: (i) => fullLine.resumeWithBrief(db, i),
    requeueRun: (i) => fullLine.requeueRun(db, i),
    createOnboardItem: (i) => fullLine.createOnboardItem(db, i),
    createChildItems: (i) => fullLine.createChildItems(db, i),
    recordTakeover: (i) => takeover.recordTakeover(db, i),
    findTakeover: (i) => takeover.findTakeover(db, i),

    getAppCheck: (app, name, tree) => state.getAppCheck(db, app, name, tree),
    putAppCheck: (c) => state.putAppCheck(db, c),

    // v0.4 (plan-v0.4 §4): placeholders until V4-1 builds them; each rejects with `StoreNotBuilt`.
    exportBatch: () => notBuilt('exportBatch'),
    advanceExportCursor: () => notBuilt('advanceExportCursor'),
    exportBacklog: () => notBuilt('exportBacklog'),
    opaqueId: () => notBuilt('opaqueId'),
    redactBriefs: () => notBuilt('redactBriefs'),
    pruneLog: () => notBuilt('pruneLog'),
    digestRows: () => notBuilt('digestRows'),
    claimDigestPost: () => notBuilt('claimDigestPost'),

    appendLog: (entry) => log.appendLog(db, entry),
    listLog: (f) => log.listLog(db, f),
  };
}

function notBuilt(query: string): Promise<never> {
  return Promise.reject(new StoreNotBuilt(query));
}
