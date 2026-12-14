# The print box host: NixOS on a Radxa ROCK 2F

The print box runs NixOS from a microSD card. It serves the editor (`src/editor`) publicly through Caddy on
ports 80 and 443, prints to the paper printer over the network with CUPS, and reads the four buttons on the
case through the board's GPIO header.

```
flake.nix          nixosConfigurations.refactor, and the SD card image
configuration.nix  this box's choices: domain, printer, SSH keys, network
refactor.nix       the editor as a NixOS service (services.refactor): Node, Caddy, CUPS, the buttons
rock-2f.nix        the board: kernel, device tree with the buttons, U-Boot on the card
u-boot.nix         mainline U-Boot v2026.10 with Rockchip's BL31 and DDR blobs (no mainline TF-A for RK3528 yet)
editor.nix         src/editor as a package
```

Everything is mainline: Linux has the ROCK 2F (`rk3528-rock-2f.dts`, checked in 7.3), and so does U-Boot
(`rock-2-rk3528_defconfig`, checked in v2026.10).

## Before the first build

In `configuration.nix`:

1. **SSH key (required):** add your public key to `users.users.admin.openssh.authorizedKeys.keys`. There is no
   password, so the build stops without a key.
2. **Printer:** set `services.refactor.printer.uri`, for example
   `"ipp://HP-LaserJet-Pro-3002dw.local/ipp/print"`. Without it the print button only renders PDFs (into
   `/var/lib/refactor/prints/`).
3. **Domain:** set `services.refactor.domain` once a name points at the box. Caddy then gets a Let's Encrypt
   certificate and serves HTTPS on 443, and port 80 redirects to it. Until then the box serves plain HTTP on
   port 80. Either way, the network has to let ports 80 and 443 through to the box (port forwarding or a public
   address) for it to be reachable from outside.

Secrets stay on the box, never in this repository: put `REFACTOR_KEY=…` or the Hub sign-in
(`HUB_CLIENT_ID`, `HUB_CLIENT_SECRET`, `HUB_REDIRECT_URI`, see `src/editor/README.md`) into
`/var/lib/refactor/refactor.env`, then run `systemctl restart refactor`. **Set one of them before the box goes
public**: without it, anyone who finds the address can edit the zine.

## Build the SD card image

The image is for `aarch64-linux`. Build it on an ARM machine, or on x86 Linux with emulation
(`boot.binfmt.emulatedSystems = [ "aarch64-linux" ];` in that machine's NixOS config):

```sh
nix build ./src/host#sdImage
sudo dd if=result/sd-image/refactor-rock-2f.img of=/dev/sdX bs=4M conv=fsync status=progress
```

U-Boot goes onto the card at 32 KiB, before the first partition (the partitions start at 16 MiB). On its first
boot, the system grows the root partition to fill the card.

## Network

Use a **USB Ethernet adapter** in one of the USB-A ports. Any adapter Linux supports works (r8152, ax88179, …),
and it gets an address by DHCP. The board's own Wi-Fi is an AIC8800 module on USB, which has no driver in the
mainline kernel. A public server is better on a cable anyway.

## Updates

From any machine with Nix that can build aarch64:

```sh
nixos-rebuild switch --flake ./src/host#refactor --target-host admin@refactor.local --sudo
```

The editor is part of the system, so a rebuild also deploys the current `src/editor`. The zine, uploads and
prints live in `/var/lib/refactor` and are kept across rebuilds.

## The buttons

A device tree overlay in `rock-2f.nix` turns the four buttons into one keyboard (`gpio-keys`), at
`/dev/input/by-path/platform-refactor-buttons-event`. The editor listens to it (`src/editor/server/button.js`)
and prints on `KEY_PRINT`. The other three send F13 to F15, which nothing uses yet.

| button | header pin | GPIO | key | GND pin |
|---|---|---|---|---|
| print (top) | 40 | GPIO1_C0 | `KEY_PRINT` (210) | 39 |
| b2 | 38 | GPIO1_B7 | `KEY_F13` (183) | 34 |
| b3 | 36 | GPIO1_B4 | `KEY_F14` (184) | 30 |
| b4 | 35 | GPIO1_B6 | `KEY_F15` (185) | 25 |

Each button connects its GPIO to GND. The pins have internal pull-ups, so no resistors are needed. To try them on
the box: `sudo evtest /dev/input/by-path/platform-refactor-buttons-event`.

## Serial console

The debug UART is `ttyS0` at 1500000 baud (3.3 V), which helps if the board doesn't come up.

## What has been tested, and what not

Tested without the board: the configuration evaluates; U-Boot builds (cross-compiled) with both blobs in place;
the button overlay compiles and applies to the kernel's own `rk3528-rock-2f.dtb` (Linux 7.3); the editor package
runs from the Nix store.

Not tested yet: booting the real board, the buttons on real pins, and printing from the box.
