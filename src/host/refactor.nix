# The editor as a NixOS service: Node on localhost, Caddy in front of it on ports 80 and 443 (with a Let's
# Encrypt certificate when there is a domain), CUPS for the paper printer, and the buttons.
{ config, lib, pkgs, ... }:

let
  cfg = config.services.refactor;
in
{
  options.services.refactor = {
    enable = lib.mkEnableOption "the refactor zine editor";
    package = lib.mkOption {
      type = lib.types.package;
      description = "The editor (src/editor, see editor.nix).";
    };
    domain = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      example = "refactor.example.org";
      description = ''
        The public name the box answers to. Caddy then gets a certificate for it and serves HTTPS on 443
        (plain HTTP on 80 redirects there): the name must point at this box, and ports 80 and 443 must reach it.
        Null: plain HTTP on port 80 only.
      '';
    };
    printer = {
      name = lib.mkOption {
        type = lib.types.str;
        default = "zine_printer";
        description = "The CUPS queue the editor prints to.";
      };
      uri = lib.mkOption {
        type = lib.types.nullOr lib.types.str;
        default = null;
        example = "ipp://hp-laserjet.local/ipp/print";
        description = "Where the printer is (driverless IPP Everywhere). Null: no printer, the button only renders PDFs.";
      };
    };
    buttons = {
      device = lib.mkOption {
        type = lib.types.str;
        default = "/dev/input/by-path/platform-refactor-buttons-event";
        description = "The buttons' input device (the gpio-keys node in rock-2f.nix).";
      };
      printKey = lib.mkOption {
        type = lib.types.int;
        default = 210; # KEY_PRINT
        description = "The key code of the print button.";
      };
    };
    environmentFile = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = "/var/lib/refactor/refactor.env";
      description = ''
        Secrets, kept on the box, not in this repository: REFACTOR_KEY, or HUB_CLIENT_ID / HUB_CLIENT_SECRET /
        HUB_REDIRECT_URI for the 40C3 Hub sign-in (see src/editor/README.md). Read only if it exists.
      '';
    };
  };

  config = lib.mkIf cfg.enable {
    users.users.refactor = {
      isSystemUser = true;
      group = "refactor";
      extraGroups = [ "input" "lp" ]; # the buttons; the printer
      home = "/var/lib/refactor";
    };
    users.groups.refactor = { };

    systemd.services.refactor = {
      description = "refactor zine editor";
      wantedBy = [ "multi-user.target" ];
      wants = [ "network-online.target" ];
      after = [ "network-online.target" "cups.service" ];
      path = [ pkgs.cups ]; # lp
      environment = {
        NODE_ENV = "production";
        HOST = "127.0.0.1"; # only Caddy talks to it
        PORT = "8040";
        DATA_DIR = "/var/lib/refactor";
        HOME = "/var/lib/refactor"; # Chromium's profiles
        CHROME_PATH = lib.getExe pkgs.chromium;
        TZ = config.time.timeZone;
        BUTTON_DEVICE = cfg.buttons.device;
        BUTTON_KEY = toString cfg.buttons.printKey;
      } // lib.optionalAttrs (cfg.printer.uri != null) {
        PRINTER = cfg.printer.name;
      };
      serviceConfig = {
        User = "refactor";
        Group = "refactor";
        StateDirectory = "refactor";
        WorkingDirectory = "/var/lib/refactor";
        ExecStart = "${lib.getExe pkgs.nodejs_22} ${cfg.package}/server/index.js";
        EnvironmentFile = lib.optional (cfg.environmentFile != null) "-${cfg.environmentFile}";
        Restart = "always";
        RestartSec = 2;
        # some fencing that leaves Chromium's own sandbox (user namespaces) working
        NoNewPrivileges = true;
        PrivateTmp = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        ProtectKernelTunables = true;
        ProtectControlGroups = true;
      };
    };

    services.caddy = {
      enable = true;
      virtualHosts.${if cfg.domain == null then ":80" else cfg.domain}.extraConfig = ''
        encode zstd gzip
        # printing is the button's: never from outside (the editor refuses it too, see isLocal)
        respond /api/print* 403
        reverse_proxy 127.0.0.1:8040
      '';
    };
    networking.firewall.allowedTCPPorts = [ 80 ] ++ lib.optional (cfg.domain != null) 443;

    # the paper printer, driverless over the network (an IPP Everywhere printer such as the HP LaserJet Pro 3002dw)
    services.printing.enable = true;
    services.avahi = {
      enable = true; # printer.local names
      nssmdns4 = true;
    };
    hardware.printers.ensurePrinters = lib.optional (cfg.printer.uri != null) {
      name = cfg.printer.name;
      deviceUri = cfg.printer.uri;
      model = "everywhere";
      ppdOptions = {
        PageSize = "A4";
        Duplex = "DuplexNoTumble"; # long-edge flip, as the booklet needs
      };
    };
  };
}
