# asf-run's login profile (vm/skel, root-owned, copied into the home before every step).
# The home holds only the claude login and this skeleton; nothing persists between steps.
export DISABLE_AUTOUPDATER=1
export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
umask 077
