# Compliance sheet: the shadowing block (`<client>`)

> **Template. Not legal advice.** Part of the [AI use and compliance sheet](sheet.md) (its "Shadowing" section), filled by a person at signature, never by an agent. Plan v1.x SHD, manual item K6; design: [shadowing](../../../docs/shadowing/README.md). **Shadowing is off until this block is filled.** No code checks that the records below are genuine: `factory shadow` checks only that they are present, dated and coherent. A client that refuses the purpose-limit term is still served, with shadowing off.

Filled on `<date>` by `<person>`. Every `<…>` is filled or the line is struck.

## The records (K6)

| Record | Where it is kept | Date |
|---|---|---|
| The signed purpose-limit term (counsel's wording): work, never a worker; no scoring, ranking, timing or comparison of people; no emotion or frustration inference; no use in appraisal or discipline | `<document reference>` | `<date>` |
| Works council: `<"none exists" \| its written agreement, before any consent>` | `<document reference, or "none">` | `<date>` |
| DPO's written agreement (SMB size: required) | `<document reference, or "not required">` | `<date>` |
| Each shadowed person's **written** consent, one per person and named task, for the one purpose `describe-one-named-task` | `<where the signed consents are kept>` | per consent |
| Who can view any recorder console, its retention, and deletion there at merge; any admin who can view all takes (flagged) | `<names or "no recorder is used">` | `<date>` |

**Fallback, one step at a time** (a refusal or no answer from the works council or the DPO): media → session only → self-shadowing → documents only. The level below is the one in force.

**Media paths are off** in this version (owner call 7): only the session and text paths run (an agent session, a terminal cast with no input capture, documents, transcripts and a typed description the person wrote). Video, recorder exports and screenshots are refused until the local speech-to-text and frame OCR spikes pass and a release turns them on.

**Residuals, stated to the client.** Scanned text reaches the person's own model provider under their seat's terms. Names of people, customers and accounts are not caught by the mask: the person redacts before the take, and two reviews are the last wall. Raw takes live on the person's machine only and are deleted at merge or withdrawal (`prep.sh clean`).

## The block `factory shadow` reads

The person passes this file as `--sheet` (YAML). Field by field, it is what the table above records; an unknown field is refused.

```yaml
version: 1
client: <client>                     # the controller
size: <solo | startup | smb>
level: <session-only | self-shadowing | documents-only>   # media: not in this version
purposeLimitTerm:                    # absent: shadowing is off for this client
  signed: true
  signedOn: <yyyy-mm-dd>
  documentRef: <document reference>
worksCouncil:
  exists: <true | false>
  agreement:                         # required where one exists, dated before any consent
    writtenOn: <yyyy-mm-dd>
    documentRef: <document reference>
dpo:                                 # required at smb size
  agreedOn: <yyyy-mm-dd>
  documentRef: <document reference>
factoryOwners: [<opaque ref>, <opaque ref>]   # owners of .factory/**; the second certifier is one of them
layout: <single-repo | control-repo>
outcomeCheckDir: <test/outcome-checks>
```

## One person's consent record

The person shadowed keeps their own record and passes it as `--consent`. Opaque references only, never a display name.

```yaml
version: 1
subjectRef: <opaque ref of the person shadowed>   # the person who starts the take
task: <the one named task>
form: written
signedOn: <yyyy-mm-dd>
documentRef: <where the signed consent is kept>
purpose: describe-one-named-task
inputs: [session, document, typed-description]
expiresOn: <yyyy-mm-dd>                            # optional
withdrawnOn: <yyyy-mm-dd>                          # set when the person withdraws
```
