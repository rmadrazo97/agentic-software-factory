# Handover

Written by spec 2 and kept current until go-live. Everything the client needs to run the product, or to leave, without us. It holds names and commands, never a key, token or password.

## Accounts and owners
One line per account: the service, the organisation that owns it, who in the client holds the owner role, the data region, and which of us are invited members.
- <service>: <owning organisation>, owner <person>, region <region>, members <names>

## Plans and prices
One line per paid or free plan, with its monthly price, and the total against the pitch's monthly hosting ceiling.
- <service>: <plan>, <price per month>
- Total: <total per month> of a ceiling of <ceiling>

## Deploy
How a change reaches production: the protected branch, the CI job that deploys, and the deploy environment that holds its secret.
- <one or two lines>

## Rollback and restore
The exact commands or dashboard steps. Only a person runs them. Note what a rollback pauses, such as the platform's auto-deploy.
- Rollback: <steps>
- Restore: <command, into a new instance>
- Last restore test: <date, duration>

## Exit
One line per bought service, and one for the app and its data: how the client takes its users and data out, and what replaces the service.
- Database: <dump command and where dumps are kept>
- App: <the committed container file and how to run it elsewhere>
- <service>: <user or data export, and its documentation link>

## Open items
What is not done at handover, and who owns it.
- <item>: <owner>
