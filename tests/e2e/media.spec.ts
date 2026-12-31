/** e2e：媒体页体验批次（T-164~T-170）：资源树 / 筛选叠加 / 卡片 / 灯箱状态机 / 工具条 / 多选批量条。 */
import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { dismissTour, gotoWorkbench } from './helpers';

const FIXTURE = path.resolve(process.cwd(), '.tmp-test', 'e2e-fixture-media');
const EMPTY_FIXTURE = path.resolve(process.cwd(), '.tmp-test', 'e2e-fixture-media-empty');

// 1x1 透明 PNG（够验证缩略图 / 灯箱 <img> 请求成功）
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const SHORT_MP4 = Buffer.from(
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAAIZnJlZQAAEqFtZGF03ABMYXZjNjMuMS4xMDAAAmClVJDacjLzx6eeNV5y5arrJEeUki/MJBt3A/Beq9i77hstqWkf49Lze96vyeBtTFVjbNaa8+slJpqqYrmKoyaUslLJaaUmjJQpRkoyUSa0NobQwMbNgwMiRAxs2bNokSKU2bNxRRRRRRRRRRRRRRRIiiiiiiiRERESERRREUUSIooiiiii4AAAAlQGBf//UNxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjMgMDQ4MGNiMCAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0xIGRlYmxvY2s9MDowOjAgYW5hbHlzZT0wOjAgbWU9ZGlhIHN1Ym1lPTAgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MCBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTAgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9MCB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9taW49MTAgc2NlbmVjdXQ9MCBpbnRyYV9yZWZyZXNoPTAgcmM9Y3JmIG1idHJlZT0wIGNyZj00MC4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTAAgAAAAcRliIQ6DGABz05GQq4AKFnw6CEQCLta3+SiMnwraCAExCwWTJCbubQBGY5SBqdSmRIs8fLAALAACAPxAEBIOAAaAAEAiIwcAAsAAIEnEBAAECmIAAaLDGAB++JDe5gAVnvw73h4EkP6fgcQz3MKjAAEAAIATjAMBeZIfwAfLmKWFDb3wfwtgAgiHpaUgqGL/Btyw6Q5d2Qfxr7hCAmHCgOjcFjDHIFvwNRwZAENA4LOAFwfsYwXyAd/hZlt3g2csOkcvwMAASoKEQBKFwOQFVGQXHjSAoMeLQs4ARmBWQ4Ys/9bf5LllEpcyUVLKKlzhgAGaDRAAijjAQsjHBC7gZCoxiPjCzgAc8NiJnO5DFX/+ACO96F3zBExSyCEa5hAlZggPKmB0HFP0xTjHQ9CzgOgLgACASmKqqoIc1rK8CwqqqnAsKcCwIIAAgBRAADZZ7OGArKzuHsz4doiPSFbACJcFEh0AEAAIANAwoDQOIAQAAgFHed53nfv39/ws4HBcAAQAkw7u73u7u944AAgXxAABAIkvy+XlmLimF8BwBOAcUmI2YNu5/K3cyt3PwkDQwGAAJhpOBYxALEJRqABOd5CgAVzgAE4lNrJXZRTqynVkunP8+3Gmzxq//rX79ca41ev/7Xj+fPGuNXr/+L3/nzxrrWrDf62NH0UGAugTLCFn6nWbymNucBnOAwM7hMwMDO4SEgwM7hISDAwM7uEhKwYGBndwkJOQmwl3+EKsN1PnLlelK3pQm9mblCSpLMGlCQkleBpQkJJXnBjZsJCSoNm4MDGwkJKscvENRRRQaiiiijcbXRRwAE68osa1457/Z+/t8W6aaXqpcjjkkkiJA7n986bs2Y2f3IZPgwz+4GT4MM/vCPj4Az+4HD4Az+4GT4A4AEIMoninWsr5//s/x/6/+13xd6q99e/1vx99u3LqVRea2KF0IwIqKDUUUGoFC6DWjYSzEs0zOub81Pg7fmcAQgyiiJ9QIdIyvX/9+//1/FzjXGTzuvHxXj427hWspMsJ51HOop51TzznnUJ5z1ZSqb6XHuqn5XgHPF4mKYKFXABCjKKAo0Ih1aq9//7X5/9f/JfGpcnXr193z+NuzwyXirqYPlFEt8xooooooooquKCREVKr1iUv6FNKZC9DtmAX4AAAAAKQZogqLwR+LvEQAEGMpTjXRiHREHQiFVev/6b/1/2l8XNZ1m+/v3v2ndw8JJTALq6MOfwcHp16/y1ym1zzzfSixlzD1VLPYdotXf2/0llgLWiN7cjDTreDXYybrcSccQiAySN2RrUcAEMMos6IQ6Ig6ERaMev/6Xf/t/7Xq9SWo1P0/fI628u8qJQ+n0+kibi+n0+n0o+n0+lA1wc/nA23Ase4ZAxDw3hQDbDE83KdLOkPdFjFFoCVpjvnNSzgXvrTVrFwAEAMpzogV6EQ6lmd//3e/+//W5xNXqt8fx+/OdN08tCpMvAiYmGk7D0MbAYePHlzLwzSCL4ZztGlttYmvqLNR1hKbB/BKAqDGQ2jgEKMpCWNDirRCHRCHRCHSDf/0n+/1HUuSHr41+387de6qSVRABgYG7xlOwMfiW4/AGJXgYkDZjnJV+b3Qg5pQKU00viTLwlC/XAYlaCs7A/m3QXrwAAACBBmkBKLwUWouq03PKvUy/gosw0ywrLfbUyMvWOfJi+SAEEMpCWMlCfQiHQiHQiPSt1z/b9P/b2l610s8Z8O+seFTM85cmSgDSy+8t5DDLQXn9EIoooiiESIlcYYpERFLlOR8tzYUS/B3wJBSYqOjhS2JFJi5PhXzLwhbi4AQYykJYySKNCIdCJNCI9CQVVv/jv/2l3rU1mj8/rf7fvt3KLykyWAm7d9un1zLlAbJIa88888l555PmtKW3rjNEkrGeNchH4bJ9an0uOE4R8thLHRgwxzxnFDuk2zb0td7Fp8E4cK9UU5YSrCDvUEO8BCDKIljI4q0Ih1aq+fz+3/rxJxq+KTnn785xTt7VV5KlXg+lFCFn/TQgXjhAF0UUUUUUUN628LYnrJZiW6RZqOi0necpAtwEEMoh2UY6ERaURaJtP/Tv/n9d3fCe295v2v8/geD3qKntVQTzzmMUIkyIRABZj0EaDfv30/DfS96d/NS96K0uUaWTyJhTli64aSvdxv+cMlWMVFWtPPzkw3lGSXAAAAE9BmmBq80Molr74mGkH4fxwL9I3P+GI40KvF8qgS+MvhHJr5NT8MUjEG8xKqdKP4jvwxSuK0rZuYTL9sVfhji81xW2Kd/H/66xViHH5S8z+AQoykJYyUM9Cpz/43/z8Xeru0q/t9774qevapMgt3AGBgbzEXqVFmbfvQ+XHj8uPGqH5RF8hsO+dirE5jFlv6jnDnSvTC6qVy5gXpWsLrxUI69vGl6L0rJakEnp9zdT2znKNYFrfjCdnWmROthw77KX5FYXlPHwA+jKQdjJgm0Ih1but//t4+P/e7vXGTVV7/fPf6PPMpdVKqBGLMmrKPz/ro8b9/vT+xyGLhJQlLhkEhMCtdLHiXIqLd9iSQvwBCjKYljRA10Iz/8M/3+rmruzW881353M65u8lSrdwZ2dnDJRlEl2CVI8AJCQkJuhNMrMVWlXKT4G25r1ov5POa40kjFJJaINXm0fD9tisFTJfclE44ps3afsUeOU93y8bC5ysR1/8I5e229cVVzvKOvRynKRKN+ABAjKIdkKOjEWjEOjILmq//D3/f/m5rq+t5Nft/PPfxTwoqMl7sKKKAVhN0cBXLgooooMugy/1PgswM7Bh5GAWq0KfDgBGZoeajCZwx+XgWrkU986cFhfYkn4AD8ABCDKIljJAp0Ih0Ih1Ks9f9p/61d64vSqv5+OPz+Nu3w6qZKiYPlzTnZfWvd0cbmTzzzqnnnPsQT9L+5TIgUve78kykL4E/ikCdorHu4AAAAAsQZqAai8FFqovu5WVeHKvFZk4Mfi1/4Yz0FdyUrJlir59Pvhu1uVODdx3fLABCDKIljJQp0Yh0Ih0qq+359//a7nHGnFbv3+++fLDupqZKqBxiiWreLUO2/8KMqKIoi4xRfLjFNzIIpqUpcxKp4nsEJatPlqlBJWgT7StSt2qdFFDgAEGMoh2QY6Eg6EQ6ESaERaFif9vn/r7W4u7u6r8/h9v527isvEhQ53njWHI8/1/qyZ9Br169c9ac5s89c7pcKxJTudVzqlB9aykURlD63g3o6ulb2ExtuyKXvLJxHin+UU6qHKbZUMt78ABCjKQljJQp0Ik0Ih0YhHj/jn/T9ZNauLvffxXfVMdtrDNUAkJCfPQ1CGiFtjQA+lFFFG5s2uChK1mdY4Zcx/KRejwEYyspOUiSwLIZrA0p3JaXLE0pK3eHKXpOqXai1hwAP4yiHZEILdCIdQIdE5nf/p3/1+93qa1zw337V8/z28eW14ThQPP6gmUJMLWIFXbADAwMDF3WvG9CP9e6dLlFySZxd5uc6AXCJbgAAAAPkGaoHryYSsFZFH/fcu/4YjXlzIvjivgVfi2I74ctFJRWZP5aP4KIaZaItn+q4MvBJdqKZUYfWr4Jr27duzAAQwykJYyaJNCIdCIdGYtIPX/Hj/f95euIjU/T9ec807NtVdZpUoAwMDQKUnD8XPzUPl8vl8vl8qubLVVVzZTwoqy1GAn38SjYfKD8FEJAvxjD2lKSITqvDU7zW28HAECMoh2QlCfQiHQiHQiHTt13/29/+v81etXwpvx98+f528DxntKioCIogOo/J+ol+ghyiiiiiJAcpKIiYSsoElyS5GEY8abkqVgfIWCvG+A78ABCDKQljJQn0Ij0Ii0Jh0Ih0Q5//bj/2knGrkq979nPWO3vzVa2uUwBISE9+z+s50Kk1Aa888889z87vOxl7yd15S5LgtLs1WfOO2T7ZEgVkbLu5nOuu22ULdOIy7nWs0vxzVvqVSR4w3cAQYyiJYxjpRDohDoRDomV9vX6f+13er00rX5/fx6/endSiZl1UH0ooQ2KAJarb9wgy9mzZs2bGzZGPrkjMr0iUlsJJkHbleOCvRXpwuj3fhNBe0IZkTfwAAAACtBmsB6LwUWDi6b3dGK8MbVZcuZFHPrf+CiektttNKs3w5YaOLlTpl+pqFgAQQyiHZBjoRHohHoSFoWVP/Hj/53d6vhLT7ezfWPDv23UuytUPlPOYpV5KFG6Rpdojb9+/fe+/fe996lW+Gn5QKLnN6iSnFPAkCbVi1RULEBlq6v5UdY0iWl+kL6pIByoVHLSe4lnVHwAQoykJYySKNCItEItCIdEIdCqt/8eP/bhfVy5Mrn758/g7Mm7lUmLAMil8xNaQJnQ27XAVFFFFFFFET8KCKGApcri3ryXIKQtfVSUu4nnhvk8St65EIkM5tUz3lBa6rzWnG/AQIyiJY0ILdCI9Syvn+3f/X4u704tt8/rvn65ePPVJu6upQeeedb8/tu4atkoAMDAyOWuSbHlnWk5EonR3NrznlhSVp5kgWJcJpFTFwBCjKQljRIp0Qj0Qh0inr/Xv/y9pq9SS1ePjfPtDtnM1TKq6ASEhMajPpKwCqbsAJCQkJCRITNTK5YQhLUuHS3TMWtZOTGRlLdrlwlKSXOpOwVslOKtWwnTgkW08ABAjKIdkRAr0Ih0RE0RBZk//D1+/+8u9XeqyvH1nr8cvDw8qhKlBa6DHEwVoWgSKrwAYePTTTLXnNgEzethRtS5S/mP2TNcevin14UlGjXxBfeazGLROqbP2YMhGeSUAKiIKPiahGVjGAq5rF844AAAAAyQZrgei8MRr2X2aTuUY4z1eMLH4c2aYrMnbHl/wxSvR1plrvM+DvxLvgksIeZG5eVJYABCjKQljJRrE2iEI3/+D/n2txrVqT7fje/Md8M0od0AGBgbvHqdh53Atx+E/NPzTzz/KqI51P7Kn+BeJdJW7nFU76095dReHIBVG6O+vXR9vcVyK8TP41sTUk3ZH2YM+nsloD6XW1WpNHjiaZMtSnAAQQykOUdCIdCIdGItEIm8+f/p/H/r/1l8a4S84/b98/P7476qirSpgBpZcI/X64ooooooolFlimmQgv4yUgMaWgMAoCssUK9I1mjqHnlFkNmtqlllyS8U9RGuxaO7FOCDsvqcAFOMpMa1OPX9p/Pxxji3nctd1ccKWWurqwAADEduTDA8PDz7biAAAYVGHh4e7iAAAU9oeHh7uIAAB3jDw8+7gABwAFEMosaEg6Mg6Eg6EQ6EQ6FzjvPwmuqnFaLk1UcurTi7kksP/Hx8J0ZPj4+G3ff39wPj4+MwT7+8IGT4+DB339/cH+PjMA77+4A9/f3AA+Pj4AdAz+/uQOYv4/xiEv4fwgcAAAGj21vb3YAAABsbXZoZAAAAAAAAAAAAAAAAAAArEQAAInQAAEAAAEAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAAAKJdHJhawAAAFx0a2hkAAAAAwAAAAAAAAAAAAAAAQAAAAAAAInQAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAABAAAAAJAAAAAAAJGVkdHMAAAAcZWxzdAAAAAAAAAABAACJ0AAAAAAAAQAAAAACAW1kaWEAAAAgbWRoZAAAAAAAAAAAAAAAAAAAKAAAACAAVcQAAAAAAC1oZGxyAAAAAAAAAAB2aWRlAAAAAAAAAAAAAAAAVmlkZW9IYW5kbGVyAAAAAaxtaW5mAAAAFHZtaGQAAAABAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAFsc3RibAAAALhzdHNkAAAAAAAAAAEAAACoYXZjMQAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAABAACQASAAAAEgAAAAAAAAAARRMYXZjNjMuMS4xMDAgbGlieDI2NAAAAAAAAAAAAAAAABj//wAAAC5hdmNDAULACv/hABZnQsAK2hH+fARAAAADAEAAAAUDxImoAQAFaM4DnIAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAA22AAAAAAAAAAYc3R0cwAAAAAAAAABAAAACAAABAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAQAAAAEAAAA0c3RzegAAAAAAAAAAAAAACAAABCAAAAAOAAAAJAAAAFMAAAAwAAAAQgAAAC8AAAA2AAAAMHN0Y28AAAAAAAAACAAAAMcAAAaGAAAH7QAACYIAAAu3AAANUwAADwcAABEbAAADMXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAIAAAAAAACJ0AAAAAAAAAAAAAAAAQEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAidAAAAQAAAEAAAAAAqltZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAKxEAACN0FXEAAAAAAAtaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAFNvdW5kSGFuZGxlcgAAAAJUbWluZgAAABBzbWhkAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAIYc3RibAAAAH5zdHNkAAAAAAAAAAEAAABubXA0YQAAAAAAAAABAAAAAAAAAAAAAQAQAAAAAKxEAAAAAAA2ZXNkcwAAAAADgICAJQACAASAgIAXQBUAAAAAAH9vAAB/bwWAgIAFEghW5QAGgICAAQIAAAAUYnRydAAAAAAAAH9vAAB/bwAAACBzdHRzAAAAAAAAAAIAAAAjAAAEAAAAAAEAAAHQAAAAZHN0c2MAAAAAAAAABwAAAAEAAAABAAAAAQAAAAIAAAAFAAAAAQAAAAMAAAAEAAAAAQAAAAUAAAAFAAAAAQAAAAYAAAAEAAAAAQAAAAgAAAAFAAAAAQAAAAkAAAAEAAAAAQAAAKRzdHN6AAAAAAAAAAAAAAAkAAAAlwAAAKIAAAA8AAAAPgAAAEEAAABCAAAAXQAAAF0AAABLAAAAVAAAAFwAAABxAAAARwAAAF0AAAB3AAAASAAAAHgAAABdAAAATgAAAFYAAABqAAAAYQAAAEsAAABeAAAAUgAAAGoAAABYAAAAaQAAAGMAAABNAAAAXQAAAG8AAABwAAAAZAAAAEIAAABiAAAANHN0Y28AAAAAAAAACQAAADAAAATnAAAGlAAACBEAAAnVAAAL5wAADZUAAA82AAARUQAAABpzZ3BkAQAAAHJvbGwAAAACAAAAAf//AAAAHHNiZ3AAAAAAcm9sbAAAAAEAAAAkAAAAAQAAAGF1ZHRhAAAAWW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALGlsc3QAAAAkqXRvbwAAABxkYXRhAAAAAQAAAABMYXZmNjMuMS4xMDA=',
  'base64',
);
const LONG_MP4 = Buffer.from(
  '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',
  'base64',
);
const ANIM_GIF = Buffer.from(
  'R0lGODlhQAAkAPcfMQAAACQAAEgAAGwAAJAAALQAANgAAPwAAAAkACQkAEgkAGwkAJAkALQkANgkAPwkAABIACRIAEhIAGxIAJBIALRIANhIAPxIAABsACRsAEhsAGxsAJBsALRsANhsAPxsAACQACSQAEiQAGyQAJCQALSQANiQAPyQAAC0ACS0AEi0AGy0AJC0ALS0ANi0APy0AADYACTYAEjYAGzYAJDYALTYANjYAPzYAAD8ACT8AEj8AGz8AJD8ALT8ANj8APz8AAAAVSQAVUgAVWwAVZAAVbQAVdgAVfwAVQAkVSQkVUgkVWwkVZAkVbQkVdgkVfwkVQBIVSRIVUhIVWxIVZBIVbRIVdhIVfxIVQBsVSRsVUhsVWxsVZBsVbRsVdhsVfxsVQCQVSSQVUiQVWyQVZCQVbSQVdiQVfyQVQC0VSS0VUi0VWy0VZC0VbS0Vdi0Vfy0VQDYVSTYVUjYVWzYVZDYVbTYVdjYVfzYVQD8VST8VUj8VWz8VZD8VbT8Vdj8Vfz8VQAAqiQAqkgAqmwAqpAAqrQAqtgAqvwAqgAkqiQkqkgkqmwkqpAkqrQkqtgkqvwkqgBIqiRIqkhIqmxIqpBIqrRIqthIqvxIqgBsqiRsqkhsqmxsqpBsqrRsqthsqvxsqgCQqiSQqkiQqmyQqpCQqrSQqtiQqvyQqgC0qiS0qki0qmy0qpC0qrS0qti0qvy0qgDYqiTYqkjYqmzYqpDYqrTYqtjYqvzYqgD8qiT8qkj8qmz8qpD8qrT8qtj8qvz8qgAA/yQA/0gA/2wA/5AA/7QA/9gA//wA/wAk/yQk/0gk/2wk/5Ak/7Qk/9gk//wk/wBI/yRI/0hI/2xI/5BI/7RI/9hI//xI/wBs/yRs/0hs/2xs/5Bs/7Rs/9hs//xs/wCQ/ySQ/0iQ/2yQ/5CQ/7SQ/9iQ//yQ/wC0/yS0/0i0/2y0/5C0/7S0/9i0//y0/wDY/yTY/0jY/2zY/5DY/7TY/9jY//zY/wD8/yT8/0j8/2z8/5D8/7T8/9j8//z8/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQEDQAfACwAAAAAQAAkAAAI/wABCBwo8IDBgwfwHVvIcCGwhxAf/phIcSKOixgvGsTHseO/jyA/EiSIcKPChgwjRqxYMWPGgx05hgw5cmDJjihTqpTI0qJLjTA9zhRZE8BNjjkd7gTW0+dPhDGHEq0JFWfSpUyb/gQaFJ/Uf0WNmrSaE2vTH1txlEzoVWrYrkivLj2bdq1Mt0XHkkVpVuvWtQm/vmUbM+mxvj3r2hWcN+behohZKl7LmKrjuDmDzW2aY+sDwJVHEi4sdyfdv6Dx1ryMme/mxKjXBlA9kvXJzK8lewYMgDZB24YjV+z8lLfvgcBLqzz987Ps4wKT4zbtt/ja3kPD2n6mfCXn3dehA/+QjlIzddjWS87OXpQ85NwtwZfEPlM76+DwKRJ36Vy9+O1JmbdcdS4BdgB9NLV3X3cQnbVfRv0htF59Cl5mmIDeocefceytxhp3ZeXn1IbPdSjagtMN2NODGEV4UGgkoejaebqlh9BXBj1wwQcfnPDCCxT54EMPPPCwww465KAkDng0icuTMcEDTzrghIMNNtAgg0wyyiizDDHFFIPSIWQ+ccQTBz2gI48+vnDDREISeWSSxOHBJC54PIlLR/CgAw44WGb5UDDBCDPMMGAWY8xChxxzyBGPHnHEQRfs2OOPb/4wJJFG6pAkRk3mCWVH6JR6JTZaIgNMoYYSA6YxizJ5Sqakk+ao4wUntJnpDz3IieSSTIaq554c9flnoKquKkyrr8ZK5qORHlDrmpe6CeeQRSL56UXCQklsqX5emaWqhBo6TJhiMvQsrQYNphd38OpEY3w2CmUiSVXdNqOKNRYIF4w25YvfvBRNNhrABR01ML/0+jtaW0MFBAAh+QQFDAACACwAAAMAQAAeAAAI/wAFCBxIsKDBgwgJ5jj4IKFDhPkeSpxIsaLDYBYzatyYcKHBhhxDihxpEaNIkCRTKlQZElhFHCw5moxJk6PHgihr1jxwMIBOkjl/DpwplKVLijcJBlV57CDRhzAN8jToU+Szg0dDLhUAQOdTh0kfVi0KtWJXkU1FhhW4dSzZhFEnng15VW1FtxvTvuW6t69fnBYvXPgg4MSLGzcE+ujRg8eOHTp0LISJRyAugfgGwhOQDlw4bNmgIYOWTJqAZcyKGTM28NAhAUeOCDjwoGHDwScMI/4hYHHjHQIk46AsoLKAywIyC0CHDpwAbKKRAQsWTNiwYcSIqT7W9PVr2AJ5Pou4IOBD7hcCbvBeLMAx5Bw5olZGrlwAvM3gsAmABk0AsOnCCIBdMdt1B55ssw0k2AeEHaZebz20B5lkAhBnGWbKMeccdMhIJ0B1AhIjgGoCGDiQbDzRNp55uj24GA/uSRZfcfPRl9x94OQHnWjTVXdddgIYk5Zr4IWHoEXPHJPkVXUhI5CTJEV0UEAAACH5BAUNAAIALAAAAwBAACAAAAj/AAUIHEiwoMGBwQ4qXMiwocOHECNKdAhsosWLCxNi3Mixo0eJFT+KbKhxpMmTKEfmSMkSB8uUKw0+OAjgJUSXBg8cDGDzZE2Oz3oS5CnU4kyDPzce6xizoE6DRIsqxPkwqVSDTR1GxRiUI1WHVq8SzNpw68WlXiOGFWvRrMWubOOKfPDhw4kTL278+CHARw8ePHbo0JEjB848AnEJxCcQHjx06MJhywYtGrJkyZRNW8asmTEBSw8dEnDkiIADRwU8uHDBroC8Avj26CFgxw4BhHHiSaxYAD7GjwVgGw4NGTBgCYUNE0CsWDFjaEcLNH1a52oBdl/k3dv3b+DBhl3iedmdeLGAx+jAYRNQ3LgAYcqHNRcAXYD00dStX7eL90ZsH34BJpgAK4nHm28DBaceNsUJgFww8TX33DGhTSfQU6qxlh1sfPklkGC5GSgALuQxdh5kwkHTXkXwMSdhfaJZaJpOqE10zDM3oiUQMMg46FE+JsolF1xCBgQAIfkEBQwAAgAsAAACAEAAIgAACP8ABQgcSLCgwYHBDirMobChw4cNgUEciGOiRYX4LmrcyLGjQYYeQ4asKLKkyZMoP6ZcqZAky5cwY8qcSbOmzZsin5UEafNYSZc4WR4IWvIB0aMQdSLt6HOp06dQFSoNybNm05FRcV44ceLFixs/BPjw0YPHjh06cuTAgWNtHgG4cAnMKAAeOnTgwGWDFg1ZsmTKlC2jxqyZs2M+Dwk8InCowAuQP3w4IeAG2B9jBfDgIUBH2op48AjEhScjXbt5BUCDhkxiwmHDBBQrJsBYYsUCjjAW4PjBBQFcX1QOS7bs2bRrBYqGK5eugLsCsGFb3RpYMGECYhMrZsy2gEPHDu1w5j3U6AXJXb8KCNujrAC0AtaCHk0wI2pw2AQgQybAugBhwxCznQCIfYcbY7sd8IBvwFFm2Q+YkWUWWmqBtpxcuOBDF3T4QaMfMNZhF6Bs3SXm03gHOAbZRs8c06JOPvEnkUn54JNPVjhdhaNDUy0VEAAh+QQFDQACACwAAAEAQAAjAAAI/wAFCBxIsKDBgcEOKlzIsKFDg8AeSpxIsaLFixMTYtzIseODjhQjcjwAMqPHkigdkkzJ8uDHljAHrowJ8yXNmzhRzsxZ0ibLYx1x8EyZ4+DOoRx9Il0q8RnTjkCfSm14dOpBoVYtFkUadSPWoU45bs3K9IOAFzdu/BDgo0cPHjsE6MiBA2sePAJyCcSHTyA8dODAYcMWDVmyZMqUCVjGrFk1Z04PHRJw5IjAmR8/fDhx4sULAWvbvt2hYy5dAXgF4hKAC1ffv4AHQ0OGLGIwYcMEECMmwJgxoIeiWhZwgOSDCxc0e04buocAuHKLYsW7WkBf6wLQCQgsAJqA2gJuC3QYRqxYsd/ABRw6sh4z8s2dQf/40fb5DtI5TuNJXZ2vAHh/CYbNbAIAE8xtuPF2njHqDVTZZcYJkJxZaIHG1lvQzSXAV6z1V512gQ34nW24kSfAecekNxllxAl0nABmUXTMMzMC5ZRIKOVzHVk89rhQV1YFBAAh+QQFDAACACwAAAEAQAAjAAAI/wAFCBxIsKDBgcAOKlzIsKHDhwtxQJxIUWCwiTkOHqjIkWDCjgMfgBwJUaLBjSRTLsyosqXLlypNwqz48SHLmRQv4twpoCZPmDpHovzpcaJMgiINBtgZ1OFNhwB2+uw4lOBSnE07Ji0YFedUl1dHPjuYlWPVgV1HHjv4tWVYoDvTwmxLcatVpinPCpT7km7Ktx3HGizbki/HtQb9EgVJmOeJFzd+/BDgowcPHjt06MghE4/AXALxCYQHDx04bNigQUsGTJkyAcuYMWvmzNnYQwKPCDyA8sGFCx9OPIYc2UdlATt2CMjBWaJnAbhwhRZdGtxpAdCQ9RQgTNgwAcSKFZ8zdmwtbty6BfQGHvyEgBsCJle+nHmzAOeeceHBhY+/gNICnJYaMsAAE0ww3g0TngDkCYBbbgKkt5FvAgT3AmSTCdBDD8gptxkOzgkUXWijoWMaNthpZyB3wygoHnnHnBchbr35BpxwkMVHmWXIadacAHg8R6IA+AB4mmrIEMidMOARw6AxAz14hIQC+fZBcIuBlE+WXHbppUCCfVlQQAAAIfkEBQ0AAgAsAAADAEAAIQAACP8ABQgcSLCgwYMICeJIyLChw4cIc0CcSLGixYsOg01ciLFjQWATJXocKUAjyYL5TqpcybKly4YcX7oUKbOmQwAjn9ksGGAnS5w+GcZ02DNoQpo3Rx4bOXTgA6MVke7U6bEp1ItSr6p8qvWh1a4hwWL8KtZh1oovbvwQ4MNHDx47dujIkYMjHjwCcuESiE8gPHTowGGDBg0ZsmAaly1jJqCZs2fXHi09IvAAwQcXBJw48SKt2h9u3/IQoEMHDrsF8fUV8BecgMGFgQELJkzAMGLEigkwtvTQIYFHKB+wLADzB82dP7d9G3duXRx4BeDau1dAX8DgBBNGJpC2sGECihV0M8ZbwKFjhygPtPzA+AfOAtSy9SGAx+jSdQVGH7iaNbrX2AhgmGwafYebbsf0NhBlR1hm2QUXfPCeZwKA1gNzctG10F3STWfdh9hpJ6AAs9U2DHjjCZCgecCtV5xxyFX0zDEz6rRUWTimpBJVODrE1Y1lBQQAOw==',
  'base64',
);

/** 0.8s 8kHz 16bit 单声道正弦 WAV（不依赖 ffmpeg，浏览器原生可解码）。 */
function makeWav(seconds = 0.8, rate = 8000): Buffer {
  const n = Math.floor(seconds * rate);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0, 'latin1');
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8, 'latin1');
  buf.write('fmt ', 12, 'latin1');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'latin1');
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) {
    buf.writeInt16LE(Math.round(Math.sin(i * 0.35) * 9000), 44 + i * 2);
  }
  return buf;
}

test.beforeAll(() => {
  fs.rmSync(FIXTURE, { recursive: true, force: true });
  fs.rmSync(EMPTY_FIXTURE, { recursive: true, force: true });
  fs.mkdirSync(path.join(FIXTURE, 'img'), { recursive: true });
  fs.mkdirSync(path.join(FIXTURE, 'video'), { recursive: true });
  fs.mkdirSync(path.join(FIXTURE, 'audio'), { recursive: true });
  fs.mkdirSync(path.join(FIXTURE, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(FIXTURE, 'img', '01_silver_command_back.png'), PNG);
  fs.writeFileSync(path.join(FIXTURE, 'img', '01_silver_command_front.png'), PNG);
  fs.writeFileSync(path.join(FIXTURE, 'img', 'anim.gif'), ANIM_GIF);
  fs.writeFileSync(path.join(FIXTURE, 'video', 'short_clip.mp4'), SHORT_MP4);
  fs.writeFileSync(path.join(FIXTURE, 'video', 'long_movie.mp4'), LONG_MP4);
  fs.writeFileSync(path.join(FIXTURE, 'audio', 'voice.wav'), makeWav());
  fs.writeFileSync(path.join(FIXTURE, 'docs', 'doomed.png'), PNG);
  fs.mkdirSync(EMPTY_FIXTURE, { recursive: true });
  fs.writeFileSync(path.join(EMPTY_FIXTURE, 'README.md'), '# 空媒体项目\n');
});

test.afterAll(() => {
  fs.rmSync(FIXTURE, { recursive: true, force: true });
  fs.rmSync(EMPTY_FIXTURE, { recursive: true, force: true });
});

/** 打开（必要时先登记）夹具项目的「媒体」页签，并等到 7 张媒体卡片就绪。 */
async function openMediaTab(page: Page, fixture = FIXTURE, name = 'e2e-fixture-media'): Promise<void> {
  await gotoWorkbench(page);
  await dismissTour(page);
  let card = page.locator('[data-testid="project-card"]', { hasText: name }).first();
  if ((await card.count()) === 0) {
    await page.locator('[data-testid="add-project-btn"]').click();
    await page.locator('[data-testid="paste-paths"]').fill(fixture);
    await page.locator('[data-testid="paste-add-btn"]').click();
    card = page.locator('[data-testid="project-card"]', { hasText: name }).first();
  }
  await expect(card).toBeVisible({ timeout: 15000 });
  await card.click();
  await page.locator('[data-testid="project-tabs"] .ant-tabs-tab', { hasText: '媒体' }).click();
  await expect(page.locator('[data-testid="media-tab"]')).toBeVisible({ timeout: 10000 });
}

const card = (page: Page, rel: string) => page.locator(`[data-testid="media-card"][data-path="${rel}"]`);
const treeFile = (page: Page, rel: string) =>
  page.locator(`[data-testid="media-tree-file"][data-path="${rel}"]`);
const treeDir = (page: Page, dir: string) =>
  page.locator(`[data-testid="media-tree-dir"][data-path="${dir}"]`);

test('T-164/165/166/169：资源树、筛选叠加、卡片与工具条三区', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await openMediaTab(page);
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(7, { timeout: 20000 });

  // 计数与左树（默认宽屏展开，根显示「全部媒体」）
  await expect(page.locator('[data-testid="media-count"]')).toHaveText('媒体（7）');
  await expect(page.locator('[data-testid="media-tree"]')).toBeVisible();
  await expect(treeDir(page, '')).toContainText('全部媒体');
  await expect(treeDir(page, 'img')).toContainText('3');
  await expect(treeFile(page, 'video/short_clip.mp4')).toBeVisible();

  // 工具条：无重复「重新分析」；≥1200px 单行不折行（左右两区同一行）
  await expect(page.locator('[data-testid="media-toolbar"] button', { hasText: '重新分析' })).toHaveCount(0);
  const kindBox = await page.locator('[data-testid="media-kind"]').boundingBox();
  const fullBox = await page.locator('[data-testid="media-fullscreen"]').boundingBox();
  if (kindBox === null || fullBox === null) throw new Error('toolbar missing');
  expect(Math.abs(kindBox.y - fullBox.y)).toBeLessThan(16);

  // 卡片：双行文件名（同前缀可区分）、长片徽标、GIF 徽标、时长
  const backCard = card(page, 'img/01_silver_command_back.png');
  await expect(backCard.locator('.tt-mcard-name')).toHaveText('01_silver_command');
  await expect(backCard.locator('.tt-mcard-sub')).toHaveText('back');
  await expect(card(page, 'img/01_silver_command_front.png').locator('.tt-mcard-sub')).toHaveText('front');
  await expect(card(page, 'video/long_movie.mp4').locator('.tt-mcard-long')).toHaveText('长片');
  await expect(card(page, 'img/anim.gif').locator('.tt-mcard-gif')).toHaveText('GIF');
  await expect(card(page, 'video/long_movie.mp4').locator('.tt-mcard-dur')).toHaveText('0:11');

  // 点目录设范围：网格 / 计数同步；chips 出现；目录高亮
  await treeDir(page, 'img').click();
  await expect(page.locator('[data-testid="media-count"]')).toHaveText('媒体（3 / 7）');
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(3);
  await expect(treeDir(page, 'img')).toHaveClass(/is-scope/);
  await expect(page.locator('[data-testid="media-chip-scope"]')).toContainText('目录：img');

  // 树搜索与网格同步；命中自动展开
  await page.locator('[data-testid="media-tree-search"]').fill('anim');
  await expect(treeFile(page, 'img/anim.gif')).toBeVisible();
  await expect(treeFile(page, 'img/01_silver_command_back.png')).toHaveCount(0);
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="media-chip-search"]')).toContainText('搜索：anim');
  await page.locator('[data-testid="media-tree-search"]').fill('zzz');
  await expect(page.locator('[data-testid="media-tree-empty"]')).toHaveText('没有匹配的媒体文件');
  await expect(page.locator('[data-testid="media-empty-filter"]')).toContainText('没有符合当前筛选的媒体');
  await page.locator('[data-testid="media-clear-filters"]').click();
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(7);
  await expect(page.locator('[data-testid="media-filter-chips"]')).toHaveCount(0);

  // 类型筛选叠加（图片 = img 3 张（2 png + gif）+ docs 1 张 = 4）
  await page.locator('[data-testid="media-kind"]').getByText('图片', { exact: true }).click();
  await expect(page.locator('[data-testid="media-count"]')).toHaveText('媒体（4 / 7）');
  await expect(page.locator('[data-testid="media-chip-kind"]')).toContainText('类型：图片');
  await page.locator('[data-testid="media-kind"]').getByText('全部', { exact: true }).click();

  // 颜色 Popover：12 个色点（22px）带名称与命中数；选中显示「主色：红 ×」
  await page.locator('[data-testid="media-color-popover-btn"]').click();
  await expect(page.locator('[data-testid="media-color-panel"]')).toBeVisible();
  await expect(page.locator('[data-testid="media-color-panel"] .tt-color-pop-item')).toHaveCount(12);
  const dotSize = await page
    .locator('[data-testid="media-color-panel"] .tt-color-pop-dot')
    .first()
    .evaluate((el) => getComputedStyle(el).width);
  expect(dotSize).toBe('22px');
  await page.locator('[data-testid="media-color-0"]').click();
  await expect(page.locator('[data-testid="media-color-popover-btn"]')).toContainText('主色：红');
  await expect(page.locator('[data-testid="media-chip-color"]')).toContainText('主色：红');
  await page.locator('[data-testid="media-color-clear"]').click();
  await expect(page.locator('[data-testid="media-chip-color"]')).toHaveCount(0);

  // ⋯ 菜单：自动滚动与找相似收进面板
  await page.locator('[data-testid="media-more-btn"]').click();
  await expect(page.locator('[data-testid="media-more-panel"]')).toBeVisible();
  await expect(page.locator('[data-testid="media-more-panel"]')).toContainText('自动滚动');
  await expect(page.locator('[data-testid="media-more-find-similar"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="media-more-panel"]')).not.toBeVisible();

  // 视图区：裁切/适应、尺寸滑块+数字合并
  await page.locator('[data-testid="media-fit"]').getByText('适应', { exact: true }).click();
  await expect(page.locator('[data-testid="media-fit"] .ant-segmented-item-selected')).toContainText('适应');
  const sizeInput = page.locator('.tt-media-size input');
  await sizeInput.fill('200');
  await sizeInput.press('Enter');
  await expect(sizeInput).toHaveValue('200');

  // 树开关：收起后不留占位，再展开恢复
  await page.locator('[data-testid="media-tree-toggle"]').click();
  await expect(page.locator('[data-testid="media-tree"]')).toHaveCount(0);
  await page.locator('[data-testid="media-tree-toggle"]').click();
  await expect(page.locator('[data-testid="media-tree"]')).toBeVisible();
});

test('T-167：灯箱播放状态机（短片/长片/音频/动图）与键盘', async ({ page }) => {
  await openMediaTab(page);
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(7, { timeout: 20000 });

  // 筛选为「图片」时从树点开被筛掉的视频：临时并入起点，灯箱头标注「当前筛选」
  await page.locator('[data-testid="media-kind"]').getByText('图片', { exact: true }).click();
  await treeFile(page, 'video/short_clip.mp4').click();
  const lb = page.locator('[data-testid="media-lightbox"]');
  await expect(lb).toBeVisible();
  await expect(page.locator('[data-testid="lightbox-count"]')).toContainText('（当前筛选）');
  await page.keyboard.press('Escape');
  await expect(lb).toHaveCount(0);
  await page.locator('[data-testid="media-kind"]').getByText('全部', { exact: true }).click();

  // 短片：打开即静音循环播放；循环关 → 播完停末帧出重播；R 重播
  await card(page, 'video/short_clip.mp4').click();
  await expect(lb).toHaveAttribute('data-phase', 'video-short');
  const video = page.locator('[data-testid="lightbox-video"]');
  await expect(video).toBeVisible();
  await expect
    .poll(async () => video.evaluate((v: HTMLVideoElement) => ({ paused: v.paused, muted: v.muted })))
    .toMatchObject({ paused: false, muted: true });
  await expect(page.locator('[data-testid="lightbox-loop"]')).toHaveText('循环：开');
  // 空格暂停 / 继续
  await page.keyboard.press(' ');
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await page.keyboard.press(' ');
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
  // 进度条聚焦：←/→ 调进度 ±2%，空格不被劫持（仍保持暂停）
  await page.keyboard.press(' ');
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await page.locator('[data-testid="lightbox-seek"]').focus();
  const tBefore = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(tBefore + 0.005);
  await page.keyboard.press(' ');
  await page.waitForTimeout(120);
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(' ');
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
  // L 切循环：关 → 播完停末帧出现重播；R 重播
  await page.keyboard.press('l');
  await expect(page.locator('[data-testid="lightbox-loop"]')).toHaveText('循环：关');
  await expect(page.locator('[data-testid="lightbox-replay-big"]')).toBeVisible({ timeout: 5000 });
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await page.keyboard.press('r');
  await expect(page.locator('[data-testid="lightbox-replay-big"]')).toHaveCount(0);
  await expect
    .poll(async () => video.evaluate((v: HTMLVideoElement) => ({ paused: v.paused, ct: v.currentTime })))
    .toMatchObject({ paused: false });
  // M 静音切换
  await page.locator('[data-testid="lightbox-mute"]').click();
  await expect(page.locator('[data-testid="lightbox-mute"]')).toHaveText('静音');
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);

  // → 下一条：短片是最后一条，循环回到第一条音频；音频不自动播
  await page.keyboard.press('ArrowRight');
  await expect(lb).toHaveAttribute('data-phase', 'audio');
  const audio = page.locator('[data-testid="lightbox-audio"]');
  await expect.poll(async () => audio.evaluate((a: HTMLAudioElement) => a.paused)).toBe(true);
  await expect(page.locator('[data-testid="lightbox-wave"]')).toBeVisible();
  await page.locator('[data-testid="lightbox-play"]').click();
  await expect.poll(async () => audio.evaluate((a: HTMLAudioElement) => a.paused)).toBe(false);
  // 播完出现重播
  await expect(page.locator('[data-testid="lightbox-replay-big"]')).toBeVisible({ timeout: 5000 });
  await page.locator('[data-testid="lightbox-replay-big"]').click();
  await expect(page.locator('[data-testid="lightbox-replay-big"]')).toHaveCount(0);
  // 点击波形定位（右侧 85%）
  const wave = page.locator('[data-testid="lightbox-wave"]');
  const wb = await wave.boundingBox();
  if (wb === null) throw new Error('wave missing');
  await page.mouse.click(wb.x + wb.width * 0.85, wb.y + wb.height / 2);
  await expect.poll(async () => audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0.4);
  await page.locator('[data-testid="lightbox-play"]').click();

  // 翻到长片（audio → docs/doomed.png → img 两张 → anim → long_movie）
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowRight');
  await expect(lb).toHaveAttribute('data-phase', 'video-long');
  const longVideo = page.locator('[data-testid="lightbox-video"]');
  await expect.poll(async () => longVideo.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await expect(page.locator('[data-testid="lightbox-loop"]')).toHaveText('循环：关');
  await page.keyboard.press('Escape');
  await expect(lb).toHaveCount(0);
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');

  // 动图：原生循环，只给重播；R 重置图片（src 变化）
  await card(page, 'img/anim.gif').click();
  await expect(lb).toHaveAttribute('data-phase', 'animated');
  const anim = page.locator('[data-testid="lightbox-anim"]');
  await expect(anim).toBeVisible();
  await expect(page.locator('[data-testid="lightbox-play"]')).toHaveCount(0);
  const srcBefore = await anim.getAttribute('src');
  await page.keyboard.press('r');
  await expect
    .poll(async () => page.locator('[data-testid="lightbox-anim"]').getAttribute('src'))
    .not.toBe(srcBefore);
  await page.keyboard.press('Escape');
});

test('T-164/166：资源树键盘导航与卡片悬停预览（视频/长片/动图/音频）', async ({ page }) => {
  await openMediaTab(page);
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(7, { timeout: 20000 });

  // 树键盘：Home 根 → → 进第一个子目录（audio）→ Enter 切范围 → 再 Enter 清除
  const treeList = page.locator('[data-testid="media-tree-list"]');
  await treeList.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(treeDir(page, 'audio')).toHaveClass(/is-active/);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-testid="media-chip-scope"]')).toContainText('目录：audio');
  await expect(page.locator('[data-testid="media-count"]')).toHaveText('媒体（1 / 7）');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-testid="media-chip-scope"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="media-count"]')).toHaveText('媒体（7）');
  // ↓ 移到文件、Enter 打开灯箱；Esc 关闭
  await treeList.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-testid="media-lightbox"]')).toBeVisible();
  await expect(page.locator('[data-testid="media-lightbox"]')).toContainText('audio/voice.wav');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="media-lightbox"]')).toHaveCount(0);

  // 短片卡片悬停：延迟 300ms 后静音播放；移出暂停并释放 src
  const shortCard = card(page, 'video/short_clip.mp4');
  await shortCard.hover();
  await expect
    .poll(async () =>
      shortCard.locator('video').evaluate((v: HTMLVideoElement) => ({
        paused: v.paused,
        hasSrc: v.getAttribute('src') !== null,
        muted: v.muted,
      })),
    )
    .toMatchObject({ paused: false, hasSrc: true, muted: true });
  await page.mouse.move(5, 5);
  await expect
    .poll(async () =>
      shortCard.locator('video').evaluate((v: HTMLVideoElement) => ({
        paused: v.paused,
        hasSrc: v.getAttribute('src') !== null,
      })),
    )
    .toMatchObject({ paused: true, hasSrc: false });

  // 长片卡片：悬停不自动预览（不赋 src），显示「长片」徽标
  const longCard = card(page, 'video/long_movie.mp4');
  await longCard.hover();
  await page.waitForTimeout(500);
  expect(await longCard.locator('video').evaluate((v: HTMLVideoElement) => v.getAttribute('src'))).toBeNull();
  await page.mouse.move(5, 5);

  // 动图卡片：默认只显示首帧，悬停才挂真实动图，移出移除
  const gifCard = card(page, 'img/anim.gif');
  await expect(gifCard.locator('.tt-mcard-anim')).toHaveCount(0);
  await gifCard.hover();
  await expect(gifCard.locator('.tt-mcard-anim')).toHaveCount(1);
  await page.mouse.move(5, 5);
  await expect(gifCard.locator('.tt-mcard-anim')).toHaveCount(0);

  // 音频卡片：不自动播；点击播放 → 播完变重播；点按钮不打开灯箱
  const audioCard = card(page, 'audio/voice.wav');
  const audioBtn = audioCard.locator('[data-testid="media-card-audio-btn"]');
  await expect(audioBtn).toHaveAttribute('data-state', 'idle');
  await audioBtn.click();
  await expect(audioBtn).toHaveAttribute('data-state', 'playing');
  await expect(page.locator('[data-testid="media-lightbox"]')).toHaveCount(0);
  await expect(audioBtn).toHaveAttribute('data-state', 'ended', { timeout: 4000 });
  await expect(audioBtn).toContainText('重播');
  await audioBtn.click();
  await expect(audioBtn).toHaveAttribute('data-state', 'playing');
  await audioBtn.click();
  await expect(audioBtn).toHaveAttribute('data-state', 'paused');
});

test('T-166：减弱动效下关闭悬停预览与灯箱自动播放', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openMediaTab(page);
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(7, { timeout: 20000 });
  const shortCard = card(page, 'video/short_clip.mp4');
  await shortCard.hover();
  await page.waitForTimeout(600);
  expect(
    await shortCard.locator('video').evaluate((v: HTMLVideoElement) => ({
      paused: v.paused,
      hasSrc: v.getAttribute('src') !== null,
    })),
  ).toEqual({ paused: true, hasSrc: false });
  await card(page, 'img/anim.gif').hover();
  await page.waitForTimeout(500);
  await expect(card(page, 'img/anim.gif').locator('.tt-mcard-anim')).toHaveCount(0);
  await page.mouse.move(5, 5);
  // 灯箱短片也不自动播
  await shortCard.click();
  await expect(page.locator('[data-testid="media-lightbox"]')).toHaveAttribute('data-phase', 'video-short');
  await page.waitForTimeout(400);
  expect(
    await page.locator('[data-testid="lightbox-video"]').evaluate((v: HTMLVideoElement) => v.paused),
  ).toBe(true);
  await page.keyboard.press('Escape');
});

test('T-170：多选、批量条、范围选、导出清单与删除进回收站', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openMediaTab(page);
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(7, { timeout: 20000 });

  // 多选开关（默认关）→ 开启后卡片与树出现复选
  await expect(page.locator('[data-testid="media-batch-bar"]')).toHaveCount(0);
  await page.locator('[data-testid="media-multi-toggle"]').click();
  await expect(page.locator('[data-testid="media-card-check"]')).toHaveCount(7);
  await expect(page.locator('[data-testid="media-tree-file"] input[type="checkbox"]')).toHaveCount(7);

  // 网格点选 + 树勾选同步
  await card(page, 'img/01_silver_command_back.png').click();
  await expect(page.locator('[data-testid="media-batch-bar"]')).toBeVisible();
  await expect(page.locator('[data-testid="media-batch-count"]')).toHaveText('已选 1 项');
  await expect(treeFile(page, 'img/01_silver_command_back.png').locator('input')).toBeChecked();
  await treeFile(page, 'docs/doomed.png').click();
  await expect(page.locator('[data-testid="media-batch-count"]')).toHaveText('已选 2 项');
  await expect(card(page, 'docs/doomed.png')).toHaveClass(/is-selected/);

  // 树内 Shift 范围选：back → anim（树顺序：back, front, anim）
  await treeFile(page, 'img/01_silver_command_back.png').click();
  await treeFile(page, 'img/anim.gif').click({ modifiers: ['Shift'] });
  await expect(page.locator('[data-testid="media-batch-count"]')).toHaveText('已选 3 项');
  for (const rel of ['img/01_silver_command_back.png', 'img/01_silver_command_front.png', 'img/anim.gif']) {
    await expect(treeFile(page, rel).locator('input')).toBeChecked();
    await expect(card(page, rel)).toHaveClass(/is-selected/);
  }
  await expect(card(page, 'docs/doomed.png')).not.toHaveClass(/is-selected/);

  // 复制路径：三行绝对路径进剪贴板
  await page.locator('[data-testid="media-batch-copy"]').click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  const clipLines = clip.split(/\r?\n/).filter((l) => l !== '');
  expect(clipLines).toHaveLength(3);
  expect(clipLines.some((l) => l.includes('01_silver_command_back.png'))).toBe(true);
  expect(clipLines.some((l) => l.endsWith('anim.gif'))).toBe(true);

  // 导出清单（CSV 下载，含所选路径）
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-testid="media-batch-export"]').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^media-list-.*\.csv$/);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  expect(csv).toContain('img/01_silver_command_back.png');
  expect(csv).toContain('img/anim.gif');
  expect(csv).not.toContain('docs/doomed.png');

  // 切换目录范围：清空选中
  await treeDir(page, 'img').click();
  await expect(page.locator('[data-testid="media-batch-bar"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(3);
  await expect(page.locator('.tt-mcard.is-selected')).toHaveCount(0);
  await expect(page.locator('[data-testid="media-tree-file"] input:checked')).toHaveCount(0);
  await page.locator('[data-testid="media-tree-clear-scope"]').click();
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(7);

  // 删除进回收站（确认弹窗 → 磁盘消失 → 清单刷新为 6）
  await card(page, 'docs/doomed.png').click();
  await expect(page.locator('[data-testid="media-batch-count"]')).toHaveText('已选 1 项');
  await page.locator('[data-testid="media-batch-delete"]').click();
  const confirm = page.locator('.ant-modal-confirm');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('删除这 1 项');
  await confirm.locator('.ant-btn-dangerous').click();
  await expect
    .poll(() => fs.existsSync(path.join(FIXTURE, 'docs', 'doomed.png')), { timeout: 10000 })
    .toBe(false);
  await expect(page.locator('.ant-message')).toContainText('已移入回收站');
  await expect(page.locator('[data-testid="media-card"]')).toHaveCount(6, { timeout: 15000 });
  await expect(card(page, 'docs/doomed.png')).toHaveCount(0);
  await expect(page.locator('[data-testid="media-batch-bar"]')).toHaveCount(0);
});

test('T-170：批量移动到目标目录并刷新清单', async ({ page }) => {
  await openMediaTab(page);
  await expect(card(page, 'audio/voice.wav')).toBeVisible({ timeout: 20000 });
  await page.locator('[data-testid="media-multi-toggle"]').click();
  await card(page, 'audio/voice.wav').click();
  await expect(page.locator('[data-testid="media-batch-count"]')).toHaveText('已选 1 项');
  await page.locator('[data-testid="media-batch-move"]').click();
  await expect(page.locator('[data-testid="movecopy-modal"]')).toBeVisible();
  await page.locator('[data-testid="movecopy-input"]').fill('docs');
  await page.locator('[data-testid="movecopy-ok"]').click();
  await expect
    .poll(() => fs.existsSync(path.join(FIXTURE, 'docs', 'voice.wav')), { timeout: 10000 })
    .toBe(true);
  expect(fs.existsSync(path.join(FIXTURE, 'audio', 'voice.wav'))).toBe(false);
  await expect(page.locator('[data-testid="media-batch-bar"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="media-card"][data-path="docs/voice.wav"]')).toBeVisible({
    timeout: 15000,
  });
});

test('T-164：项目没有任何媒体时不渲染左栏，空态给重新分析入口', async ({ page }) => {
  await openMediaTab(page, EMPTY_FIXTURE, 'e2e-fixture-media-empty');
  await expect(page.locator('[data-testid="media-empty-project"]')).toContainText('未发现媒体文件');
  await expect(
    page.locator('[data-testid="media-empty-project"] button', { hasText: '重新分析' }),
  ).toBeVisible();
  await expect(page.locator('[data-testid="media-tree"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="media-tree-toggle"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="media-count"]')).toHaveText('媒体（0）');
});
