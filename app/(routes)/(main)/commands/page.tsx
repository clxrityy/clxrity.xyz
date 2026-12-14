import CommandsFilter from '@/components/commands/CommandsFilter';
import { getCommandManifest } from '@/lib/discord/syncCommands';
import "./commands.css";
import styles from '@/components/commands/commands.module.css';

export default function Page() {
    // Built from the same registry that is synced to Discord, so the list always matches the bot.
    const manifest = getCommandManifest();

    return (
        <div className={styles.commandsContainer}>
            <div className={styles.commandsInner}>
                <h1 className={styles.commandsTitle}>hbd commands</h1>
                <CommandsFilter commands={manifest} />
            </div>
        </div>
    );
}
