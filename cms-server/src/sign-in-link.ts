// The command that prints a link which signs an owner in, for when the usual way does not work. It runs beside the
// server, as the server's user: the accounts are closed to every other user, the one of the site's code included.
import { signInLink } from './auth/link-command.ts';
import { describeError } from './config/describe-error.ts';

try {
  process.stdout.write(
    `${await signInLink(process.argv.slice(2), process.env)}\n`,
  );
} catch (error) {
  process.stderr.write(`${describeError(error)}\n`);
  process.exitCode = 1;
}
