#!/bin/bash
# SSH wrapper for Tailscale (used by rsync). All options baked in — no quoting issues.
exec ssh -o "ProxyCommand=python3 /home/hatch/workspace/tailscale_ssh_proxy.py %h %p" -o StrictHostKeyChecking=accept-new -o BatchMode=yes -i /home/hatch/.ssh/id_ed25519 "$@"
