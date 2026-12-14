{
  description = "refactor print box: a Radxa ROCK 2F that runs the zine editor and prints it";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      system = "aarch64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
      # the editor's source: the flake lives in src/host, the editor next to it (a flake in a git repository
      # sees only committed files, so the editor's data/ and node_modules/ never get in)
      editorSrc = ../editor;
    in
    {
      nixosConfigurations.refactor = nixpkgs.lib.nixosSystem {
        modules = [
          { nixpkgs.hostPlatform = system; }
          ./rock-2f.nix
          ./configuration.nix
          { services.refactor.package = pkgs.callPackage ./editor.nix { src = editorSrc; }; }
        ];
      };

      packages.${system} = {
        # the SD card image: dd it onto a card, boot, done (see README.md)
        sdImage = self.nixosConfigurations.refactor.config.system.build.sdImage;
        uboot = pkgs.callPackage ./u-boot.nix { };
        editor = pkgs.callPackage ./editor.nix { src = editorSrc; };
        default = self.packages.${system}.sdImage;
      };
    };
}
