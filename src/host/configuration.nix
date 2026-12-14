# The print box: what is particular to this one. Hardware in rock-2f.nix, the editor service in refactor.nix.
{ config, lib, pkgs, ... }:

{
  imports = [ ./refactor.nix ];

  services.refactor = {
    enable = true;
    # the public name, once there is one (it must point at the box; ports 80 and 443 must reach it).
    # Until then: plain HTTP on port 80.
    domain = null;
    # the paper printer the box is glued to (find it with `lpinfo -v` or in the printer's own menu)
    printer.uri = null; # e.g. "ipp://HP-LaserJet-Pro-3002dw.local/ipp/print"
  };

  networking.hostName = "refactor";
  time.timeZone = "Europe/Berlin"; # the date on the back of the cover

  # the network: a USB Ethernet adapter in one of the USB-A ports (the board's own Wi-Fi, an AIC8800 on USB,
  # has no driver in the mainline kernel). Any adapter Linux knows works (r8152, ax88179, …), by DHCP.
  networking.useDHCP = true;

  # administration over SSH, by key only
  services.openssh = {
    enable = true;
    settings = {
      PasswordAuthentication = false;
      KbdInteractiveAuthentication = false;
      PermitRootLogin = "no";
    };
  };
  users.users.admin = {
    isNormalUser = true;
    extraGroups = [ "wheel" ];
    # your public key(s): the image doesn't build without one (there is no password)
    openssh.authorizedKeys.keys = [ ];
  };
  security.sudo.wheelNeedsPassword = false;
  assertions = [{
    assertion = config.users.users.admin.openssh.authorizedKeys.keys != [ ];
    message = "src/host/configuration.nix: add your SSH public key to users.users.admin, or nobody can log in.";
  }];

  nix.settings = {
    experimental-features = [ "nix-command" "flakes" ];
    trusted-users = [ "@wheel" ]; # deploy from another machine: nixos-rebuild --target-host
  };
  # small box, small card: keep the store tidy
  nix.gc = {
    automatic = true;
    dates = "weekly";
    options = "--delete-older-than 14d";
  };
  documentation.enable = false;

  environment.systemPackages = with pkgs; [ evtest usbutils ]; # evtest: try the buttons

  system.stateVersion = "26.11";
}
