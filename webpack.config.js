const path = require("path");
const CopyWebpackPlugin = require("copy-webpack-plugin");

module.exports = {
  entry: {
    app: "./src/app.ts",
    dialog: "./src/dialog.tsx"
  },
  output: {
    filename: "src/[name].js",
    publicPath: "/dist/"
  },
  devtool: "inline-source-map",
  devServer: {
    https: true,
    port: 3000,
    // Raiz do URL mostrava listagem de ficheiros; os bundles estão sob /dist/ (ver vss-extension.json).
    before(app) {
      app.get("/", (_req, res) => {
        res.redirect("/dist/index.html");
      });
    }
  },
  resolve: {
    extensions: [".ts", ".tsx", ".js"],
    alias: {
      "azure-devops-extension-sdk": path.resolve(
        "node_modules/azure-devops-extension-sdk"
      )
    }
  },
  stats: {
    warnings: false
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: "ts-loader"
      },
      {
        test: /\.scss$/,
        use: [
          "style-loader",
          "css-loader",
          "azure-devops-ui/buildScripts/css-variables-loader",
          {
            loader: "sass-loader",
            options: {
              implementation: require("sass"),
              sassOptions: {
                includePaths: [path.resolve(__dirname, "node_modules")],
                quietDeps: true,
                silenceDeprecations: ["legacy-js-api", "import"],
                // Evita uma única linha gigante que o css-loader 2 em produção parseia mal.
                outputStyle: "expanded"
              }
            }
          }
        ]
      },
      {
        test: /\.css$/,
        use: ["style-loader", "css-loader"]
      },
      {
        test: /\.woff$/,
        use: [
          {
            loader: "base64-inline-loader"
          }
        ]
      },
      {
        test: /\.html$/,
        use: "file-loader"
      }
    ]
  },
  plugins: [new CopyWebpackPlugin([{ from: "**/*.html", context: "src" }])]
};
