// Um erro de desenho num painel não pode apagar o programa inteiro (tela branca).
import { Component, type ReactNode } from 'react';
import { FudeEmpty } from './fude';
import { useEditor } from './store';

export class CrashGuard extends Component<{ children: ReactNode; whole?: boolean }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  override componentDidCatch(error: unknown) {
    console.error(error);
    // sem o App na tela, o salvamento automático também parou
    if (this.props.whole && useEditor.getState().dirty) void useEditor.getState().saveNow();
  }
  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const again = () => this.setState({ error: null });
    return (
      <FudeEmpty kind="erro">
        <b>{this.props.whole ? 'O programa encontrou um erro' : 'Este painel encontrou um erro'}</b>
        <span>{error.message}</span>
        <div className="row">
          <button onClick={again}>Tentar de novo</button>
          <button onClick={() => { useEditor.getState().undo(); again(); }}>Desfazer a última mudança</button>
          {this.props.whole && <button onClick={() => location.reload()}>Recarregar</button>}
        </div>
      </FudeEmpty>
    );
  }
}
