import React, { useMemo, useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import type { BookNumber, ParallelCharacterSeed } from '../types/saga';
import { downloadSharedUniverseIndex } from '../utils/storage';

interface SharedUniverseSectionProps {
  seeds: ParallelCharacterSeed[];
  onAddManualSeed: (seed: Omit<ParallelCharacterSeed, 'id' | 'sourceAgent' | 'updatedAt'>) => void;
  onDeleteSeed: (id: string) => void;
}

const SOURCE_LABEL: Record<ParallelCharacterSeed['sourceAgent'], string> = {
  AGENT_1: 'Agente 1 · Arquitecto',
  AGENT_5: 'Agente 5 · Puente de Saga',
  MANUAL: 'Registro manual',
};

export const SharedUniverseSection: React.FC<SharedUniverseSectionProps> = ({
  seeds,
  onAddManualSeed,
  onDeleteSeed,
}) => {
  const [bookFilter, setBookFilter] = useState<'ALL' | BookNumber>('ALL');
  const [search, setSearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);

  // Manual entry form state
  const [name, setName] = useState('');
  const [roleInDailyLife, setRoleInDailyLife] = useState('');
  const [bookNum, setBookNum] = useState<BookNumber>(1);
  const [chapterRef, setChapterRef] = useState('');
  const [sceneContext, setSceneContext] = useState('');
  const [easterEggsText, setEasterEggsText] = useState('');
  const [spinOffHook, setSpinOffHook] = useState('');

  const filteredSeeds = useMemo(() => {
    return seeds.filter((seed) => {
      if (
        bookFilter !== 'ALL' &&
        !seed.appearances.some((a) => a.bookNumber === bookFilter)
      ) {
        return false;
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          seed.name.toLowerCase().includes(q) ||
          seed.roleInDailyLife.toLowerCase().includes(q) ||
          seed.spinOffHook.toLowerCase().includes(q) ||
          seed.easterEggs.some((e) => e.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [seeds, bookFilter, search]);

  const handleSubmitManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !roleInDailyLife.trim() || !spinOffHook.trim()) return;
    const eggs = easterEggsText
      .split(/\n|;/)
      .map((s) => s.trim())
      .filter(Boolean);

    onAddManualSeed({
      name: name.trim(),
      roleInDailyLife: roleInDailyLife.trim(),
      appearances: [
        {
          bookNumber: bookNum,
          chapterRef: chapterRef.trim() || `Libro ${bookNum}`,
          sceneContext: sceneContext.trim() || 'Cruce orgánico en la rutina cotidiana de Claire y Ethan en Boston.',
        },
      ],
      easterEggs: eggs,
      spinOffHook: spinOffHook.trim(),
    });

    setName('');
    setRoleInDailyLife('');
    setChapterRef('');
    setSceneContext('');
    setEasterEggsText('');
    setSpinOffHook('');
    setShowAddForm(false);
  };

  return (
    <section id="semillero-universo" className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-[#D4A359]">
            Universo expandido · Alimentado automáticamente por Agente 1 y Agente 5
          </p>
          <h2 className="font-editorial text-xl font-semibold text-[#F5F2EB] mt-1">
            Semillero de Universo Compartido (Personajes Paralelos y Easter Eggs)
          </h2>
          <p className="text-sm text-[#8F95A0] mt-1 max-w-3xl leading-relaxed">
            Índice de Personajes Paralelos y Easter Eggs que se cruzan de forma orgánica en la vida cotidiana de Claire y Ethan en Boston y Seattle (familias inmigrantes, vecinos de Back Bay/South End, clientes del estudio freelance, baristas del café), listos para protagonizar sus propias novelas independientes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{showAddForm ? 'Cancelar registro' : 'Añadir personaje paralelo'}</span>
          </button>

          <button
            type="button"
            disabled={seeds.length === 0}
            onClick={() => downloadSharedUniverseIndex(seeds, 'md')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E5E2DB] bg-[#171A20] hover:bg-[#20242D] border border-[#2B303B] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Índice .md</span>
          </button>

          <button
            type="button"
            disabled={seeds.length === 0}
            onClick={() => downloadSharedUniverseIndex(seeds, 'txt')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E5E2DB] bg-[#171A20] hover:bg-[#20242D] border border-[#2B303B] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Índice .txt</span>
          </button>
        </div>
      </div>

      {/* Optional Manual Seed Form */}
      {showAddForm && (
        <form
          onSubmit={handleSubmitManual}
          className="p-5 rounded-lg border border-[#D4A359]/40 bg-[#13161C] space-y-4"
        >
          <p className="text-xs font-semibold text-[#F5F2EB]">
            Registrar personaje paralelo manual (se inyectará en el prefijo canónico de los agentes)
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-mono text-[#949AA6]">Nombre / Familia / Pareja *</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Familia Morales (Mateo y Sofía)"
                className="w-full px-3 py-2 text-xs bg-[#0B0D10] border border-[#262B35] rounded text-[#E8E6E1] focus:outline-none focus:border-[#D4A359]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-mono text-[#949AA6]">Rol cotidiano *</span>
              <input
                type="text"
                required
                value={roleInDailyLife}
                onChange={(e) => setRoleInDailyLife(e.target.value)}
                placeholder="Ej. Pareja inmigrante dueña de la panadería artesanal del barrio"
                className="w-full px-3 py-2 text-xs bg-[#0B0D10] border border-[#262B35] rounded text-[#E8E6E1] focus:outline-none focus:border-[#D4A359]"
              />
            </label>

            <div className="grid grid-cols-3 gap-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-mono text-[#949AA6]">Libro</span>
                <select
                  value={bookNum}
                  onChange={(e) => setBookNum(Number(e.target.value) as BookNumber)}
                  className="w-full px-2.5 py-2 text-xs bg-[#0B0D10] border border-[#262B35] rounded text-[#E8E6E1] focus:outline-none focus:border-[#D4A359]"
                >
                  <option value={1}>Libro 1</option>
                  <option value={2}>Libro 2</option>
                  <option value={3}>Libro 3</option>
                </select>
              </label>
              <label className="block space-y-1 col-span-2">
                <span className="text-[11px] font-mono text-[#949AA6]">Capítulos / Ubicación</span>
                <input
                  type="text"
                  value={chapterRef}
                  onChange={(e) => setChapterRef(e.target.value)}
                  placeholder="Ej. Cap. 5, Cap. 21"
                  className="w-full px-3 py-2 text-xs bg-[#0B0D10] border border-[#262B35] rounded text-[#E8E6E1] focus:outline-none focus:border-[#D4A359]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] font-mono text-[#949AA6]">Contexto de la escena paralela</span>
              <input
                type="text"
                value={sceneContext}
                onChange={(e) => setSceneContext(e.target.value)}
                placeholder="Ej. Encargan a Claire el rediseño del escaparate en South End mientras ahorran para traer a su abuela"
                className="w-full px-3 py-2 text-xs bg-[#0B0D10] border border-[#262B35] rounded text-[#E8E6E1] focus:outline-none focus:border-[#D4A359]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-mono text-[#949AA6]">
                Easter eggs sutiles (separados por «;» o salto de línea)
              </span>
              <textarea
                rows={2}
                value={easterEggsText}
                onChange={(e) => setEasterEggsText(e.target.value)}
                placeholder="Ej. La libreta de recetas en servilletas; la postal de Bogotá pegada junto a la caja registradora"
                className="w-full px-3 py-2 text-xs bg-[#0B0D10] border border-[#262B35] rounded text-[#E8E6E1] focus:outline-none focus:border-[#D4A359]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-mono text-[#949AA6]">
                Gancho argumental para novela independiente *
              </span>
              <textarea
                rows={2}
                required
                value={spinOffHook}
                onChange={(e) => setSpinOffHook(e.target.value)}
                placeholder="Ej. Historia de superación y amor resiliente al levantar su primer local propio contra el reloj de una renovación de visado."
                className="w-full px-3 py-2 text-xs bg-[#0B0D10] border border-[#262B35] rounded text-[#E8E6E1] focus:outline-none focus:border-[#D4A359]"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3.5 py-1.5 text-xs text-[#A8AEB8] hover:text-[#F4F1EA] border border-[#2A2F3A] rounded-md cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] rounded-md cursor-pointer"
            >
              Guardar en Semillero
            </button>
          </div>
        </form>
      )}

      {/* Filter Toolbar + Index Table / Cards */}
      <div className="rounded-lg border border-[#22262E] bg-[#121418] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#22262E] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#0E1014]">
          <div className="text-xs font-mono text-[#949AA6] tabular-nums">
            Índice de Personajes Paralelos y Easter Eggs · {filteredSeeds.length} de {seeds.length} registros
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar personaje, easter egg o gancho..."
              className="px-3 py-1.5 text-xs bg-[#0B0D10] border border-[#262B35] rounded-md text-[#E8E6E1] placeholder-[#6B717D] focus:outline-none focus:border-[#D4A359]/60 w-56"
            />
            <div className="inline-flex items-center rounded-md border border-[#262B35] bg-[#0B0D10] p-0.5">
              {(['ALL', 1, 2, 3] as const).map((opt) => (
                <button
                  key={String(opt)}
                  type="button"
                  onClick={() => setBookFilter(opt)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    bookFilter === opt
                      ? 'bg-[#1F232C] text-[#F5F2EB]'
                      : 'text-[#848A96] hover:text-[#DFDCD5]'
                  }`}
                >
                  {opt === 'ALL' ? 'Trilogía' : `L${opt}`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredSeeds.length === 0 ? (
          <div className="p-6 text-sm text-[#9A9FA9] leading-relaxed">
            {seeds.length === 0 ? (
              <>
                El semillero se poblará automáticamente en cuanto el{' '}
                <span className="text-[#F4F1EA] font-medium">Agente 1 (Arquitecto)</span> genere una
                Escaleta o Esbozo, o cuando el{' '}
                <span className="text-[#F4F1EA] font-medium">Agente 5 (Puente de Saga)</span> cierre un
                volumen. También puedes sembrar personajes manualmente desde el botón superior.
              </>
            ) : (
              'Ningún personaje paralelo coincide con el filtro actual.'
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#1E222A]">
            {filteredSeeds.map((seed) => (
              <article key={seed.id} className="p-5 hover:bg-[#15181F]/60 transition-colors space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-editorial text-base font-semibold text-[#F5F2EB]">
                      {seed.name}
                    </h3>
                    <p className="text-xs text-[#9FA5B2] mt-0.5">
                      {seed.roleInDailyLife}
                      <span className="mx-1.5 text-[#585E6B]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-[#7E8490]">
                        {SOURCE_LABEL[seed.sourceAgent]}
                      </span>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeleteSeed(seed.id)}
                    title="Eliminar del semillero"
                    className="p-1.5 text-[#787E8A] hover:text-[#F43F5E] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs pt-1">
                  {/* Appearances */}
                  <div className="space-y-1.5">
                    <p className="font-mono text-[11px] text-[#848A96]">Apariciones en la trilogía</p>
                    <ul className="space-y-1.5 text-[#CFCBC2]">
                      {seed.appearances.map((app, i) => (
                        <li key={i} className="leading-relaxed">
                          <span className="font-mono text-[#D4A359] tabular-nums">
                            Libro {app.bookNumber} ({app.chapterRef}):
                          </span>{' '}
                          {app.sceneContext}
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Easter Eggs */}
                  <div className="space-y-1.5">
                    <p className="font-mono text-[11px] text-[#848A96]">Easter eggs sutiles</p>
                    {seed.easterEggs.length > 0 ? (
                      <ul className="list-disc pl-4 space-y-1 text-[#C2C6CE]">
                        {seed.easterEggs.map((egg, i) => (
                          <li key={i} className="leading-relaxed">
                            {egg}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[#787E8A]">Sin easter eggs detallados aún.</p>
                    )}
                  </div>

                  {/* Standalone Novel Spin-off Hook */}
                  <div className="p-3.5 rounded bg-[#0D0F13] border border-[#22262E] space-y-1.5">
                    <p className="font-mono text-[11px] text-[#34D399]">
                      Gancho para novela independiente
                    </p>
                    <p className="text-[#E5E2DB] leading-relaxed">{seed.spinOffHook}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
