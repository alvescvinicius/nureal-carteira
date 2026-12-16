import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { rotularTabelas } from './app/core/tabelas-movel';

bootstrapApplication(App, appConfig)
  .then(() => rotularTabelas())
  .catch((err) => console.error(err));
