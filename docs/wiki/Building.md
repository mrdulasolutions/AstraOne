# Build from source

Use macOS 13 or newer with Xcode Command Line Tools and Node.js 24. Apple silicon is the current test target.

```sh
git clone https://github.com/mrdulasolutions/AstraOne.git
cd AstraOne
npm ci
npm run check
npm start
```

The start script builds the native permission module. Stop the development instance before switching to an installed copy. For a stable local installation, see [signing and build instructions](https://github.com/mrdulasolutions/AstraOne/blob/main/BUILDING.md).

[Setup](https://github.com/mrdulasolutions/AstraOne/wiki/Getting-Started) · [Developer guide](https://github.com/mrdulasolutions/AstraOne/blob/main/DEVELOPER.md) · [Contribution guide](https://github.com/mrdulasolutions/AstraOne/blob/main/CONTRIBUTING.md)
